// ====================================================================
// Parse/merge worker (module worker).
//
// Keeps NetCDF/Parquet decoding and the CONUS merge off the main thread.
// Heavy CDN libs are imported lazily on first use so a parquet-only session
// never pays for jsfive (and vice versa).
//
// Protocol (each message carries a correlation `id`):
//   in  { id, type: "parse", url }
//   in  { id, type: "parseLocal", buffer, filename }
//   in  { id, type: "merge", datasets }
//     -> result { dataset, bounds }
//   in  { id, type: "forcingLayout", source }
//     -> result { ids, variables, skipped, stats }        (data/workers/forcing.js)
//   in  { id, type: "forcingRows", source, variables, rows, withTime }
//     -> result { rows, nTimes, blocks, time, stats }
//   in  { id, type: "nexrad", buffer, ranges, moment }
//     -> result { site, cuts }                         (data/workers/nexrad.js)
//   in  { id, type: "hfIndex" }
//     -> result { nums, rows }                          (data/workers/hfindex.js)
//   in  { id, type: "hfIndexRow", row }
//     -> result { lon, lat, vpuid }
//   in  { id, type: "hucIndex" }
//     -> result { huc, name }                           (data/workers/hucindex.js)
//   in  { id, type: "hucIndexRow", row }
//     -> result [west, south, east, north]
//   in  { id, type: "nwmIds", url }
//     -> result { ids: Float64Array, fingerprint, stats }   (data/workers/nwm.js)
//   in  { id, type: "nwmSizes", url, variables }
//     -> result { sizes: { key: compressed bytes }, stats }
//   in  { id, type: "nwmHour", url, variables, rows, fingerprint }
//     -> result { time, refTime, values: { key: Float32Array }, stats }
//        (one channel_rt file; `rows` = sorted Int32Array of file rows or
//        null for all; times in epoch ms; values unpacked, fill → FILL_VALUE)
//   in  { id, type: "retroSeries", name, col, h0, h1 }
//     -> result { times, values, bytes, chunks }        (data/workers/retro.js)
//   in  { id, type: "rainMeta", href, variable }
//     -> result { shape, shard, chunk, t0Ms, stepMs, nTimes, lat0, dLat, lon0, dLon }
//   in  { id, type: "rainSizes", href, variable, shard, chunk, t0, t1, y0, y1, x0, x1 }
//     -> result { chunks: [{ t, y, x, bytes }] }        (data/workers/rain.js)
//   in  { id, type: "rainTile", href, variable, chunk, t, y, x, t0, t1, y0, y1, x0, x1, stride, scale }
//     -> result { tStart, nt, r0, rows, c0, cols, values }
//   in  { id, type: "crosswalk" }
//     -> result { comids, wbs }   each COMID's outlet wb-N (data/workers/crosswalk.js)
//   in  { id, type: "gpkg", buffer }
//     -> result { layers: [{ name, count, kinds, bbox, srs, geojson }] }  (data/workers/gpkg.js)
//   in  { id, type: "usgsCatalog" }
//     -> result { fetchedAt, params, sites }           (data/workers/usgscatalog.js)
//   in  { id, type: "plugin", module, task, … }
//     -> whatever the plugin's task returns: `module` (a URL) is imported once
//        and its export `task` called as fn(message, { lib }), where
//        lib(name) is one of the lazy CDN loaders below (plugins/host.js)
//   out { id, ok: true,  result }
//   out { id, ok: false, error }
// Matrix buffers are transferred, not copied.
// ====================================================================
import { VARIABLE_KEYS } from "../../config.js";
import { parseNetCDF, parseNetCDFBuffer } from "./parsers/netcdf.js";
import { parseParquet, parseParquetBuffer } from "./parsers/parquet.js";
import { mergeDatasets, computeAllBounds } from "./merge.js";
import { scanForcingLayout, fetchForcingRows } from "./forcing.js";
import { decodeRecords } from "./nexrad.js";
import { scanCatchmentIndex, readIndexRow } from "./hfindex.js";
import { readHucNames, readHucBounds } from "./hucindex.js";
import { fetchUsgsCatalog } from "./usgscatalog.js";
import { readNwmFeatureIds, readNwmSizes, readNwmHour } from "./nwm.js";
import { readRetroSeries } from "./retro.js";
import { readCrosswalk } from "./crosswalk.js";
import { readRainMeta, readRainSizes, readRainTile } from "./rain.js";
import { readGpkg } from "./gpkg.js";

let hdf5Promise = null;
let parquetWasmPromise = null;
let hyparquetPromise = null;
let zstdPromise = null;
let icechunkPromise = null;
let gpkgPromise = null;

// The main thread compiles the 6.5MB parquet-wasm binary once and ships the
// resulting WebAssembly.Module to every worker (structured-clone shares the
// compiled code across threads — no per-worker download). This promise resolves
// with that shared module, or null if preloading failed (fall back to a
// per-worker fetch via __wbg_init).
let resolveWasmModule;
const wasmModulePromise = new Promise((r) => {
  resolveWasmModule = r;
});

function loadHdf5() {
  if (!hdf5Promise) {
    hdf5Promise = import(
      "https://cdn.jsdelivr.net/npm/jsfive@0.3.10/+esm"
    ).then((mod) => mod.default ?? mod);
  }
  return hdf5Promise;
}

// parquet-wasm reads Parquet into an Arrow table in WASM memory; apache-arrow
// parses the transferred IPC stream on the JS side. The ESM build must have its
// WebAssembly module initialized before any API is called — here from the
// shared, precompiled module rather than a fresh download.
function loadParquetWasm() {
  if (!parquetWasmPromise) {
    parquetWasmPromise = Promise.all([
      import(
        "https://cdn.jsdelivr.net/npm/parquet-wasm@0.7.2/esm/parquet_wasm.js"
      ),
      import("https://cdn.jsdelivr.net/npm/apache-arrow@18.1.0/+esm"),
    ]).then(async ([pq, arrow]) => {
      const module = await wasmModulePromise;
      if (module) pq.initSync({ module });
      else await pq.default(); // preload failed: download per worker.
      return {
        readParquet: pq.readParquet,
        ParquetFile: pq.ParquetFile,
        tableFromIPC: arrow.tableFromIPC,
        DataType: arrow.DataType,
      };
    });
  }
  return parquetWasmPromise;
}

// hyparquet does the hydrofabric index lookups: unlike parquet-wasm it reads
// single columns and row ranges through HTTP Range requests.
function loadHyparquet() {
  if (!hyparquetPromise) {
    hyparquetPromise = import("https://cdn.jsdelivr.net/npm/hyparquet@1.31.2/+esm");
    hyparquetPromise.catch(() => {
      hyparquetPromise = null;
    });
  }
  return hyparquetPromise;
}

// zstddec: a 76 kB single-file ESM build with the wasm inlined, ~3 GB/s on
// the retrospective's 80 MB chunks (fzstd, pure JS, ran ~5× slower).
function loadZstd() {
  if (!zstdPromise) {
    zstdPromise = import("https://cdn.jsdelivr.net/npm/zstddec@0.3.4/dist/zstddec.mjs").then(
      async (mod) => {
        const decoder = new mod.ZSTDDecoder();
        await decoder.init();
        return decoder;
      },
    );
    zstdPromise.catch(() => {
      zstdPromise = null;
    });
  }
  return zstdPromise;
}

// icechunk-js reads the manifests (pure TS, Range reads through fetch);
// zarrita decodes the arrays on top of it, blosc and sharding included.
function loadIcechunk() {
  if (!icechunkPromise) {
    icechunkPromise = Promise.all([
      import("https://esm.sh/icechunk-js@0.6.1"),
      import("https://esm.sh/zarrita@0.7.5"),
    ]).then(([ice, zarr]) => ({ IcechunkStore: ice.IcechunkStore, zarr }));
    icechunkPromise.catch(() => {
      icechunkPromise = null;
    });
  }
  return icechunkPromise;
}

// sql.js (SQLite in wasm) reads a GeoPackage; proj4 reprojects it from the
// WKT in its own gpkg_spatial_ref_sys.
const SQLJS = "https://cdn.jsdelivr.net/npm/sql.js@1.13.0";
function loadGpkgLibs() {
  if (!gpkgPromise) {
    gpkgPromise = Promise.all([
      import(`${SQLJS}/+esm`),
      import("https://cdn.jsdelivr.net/npm/proj4@2.15.0/+esm"),
    ]).then(async ([sql, proj]) => {
      const initSqlJs = sql.default ?? sql;
      const SQL = await initSqlJs({ locateFile: (f) => `${SQLJS}/dist/${f}` });
      return { SQL, proj4: proj.default ?? proj };
    });
    gpkgPromise.catch(() => {
      gpkgPromise = null;
    });
  }
  return gpkgPromise;
}

// The lazy loaders, for plugin task modules: `lib("hyparquet")`.
const LIBS = {
  jsfive: loadHdf5,
  parquetWasm: loadParquetWasm,
  hyparquet: loadHyparquet,
  zstd: loadZstd,
  icechunk: loadIcechunk,
  gpkg: loadGpkgLibs,
};
function lib(name) {
  const load = LIBS[name];
  if (!load) throw new Error(`No worker library "${name}"`);
  return load();
}

const pluginModules = new Map(); // url -> import() promise

// Every typed array (or ArrayBuffer) at the result's top level, or one level
// into a plain object of them, is transferred rather than copied.
function transferablesOf(result) {
  const out = new Set();
  const add = (v) => {
    if (v instanceof ArrayBuffer) out.add(v);
    else if (ArrayBuffer.isView(v) && v.buffer instanceof ArrayBuffer) out.add(v.buffer);
  };
  if (result && typeof result === "object") {
    add(result);
    for (const v of Object.values(result)) {
      add(v);
      if (v && typeof v === "object" && v.constructor === Object) Object.values(v).forEach(add);
    }
  }
  return [...out];
}

async function runPluginTask(data) {
  if (!pluginModules.has(data.module)) {
    const p = import(data.module);
    pluginModules.set(data.module, p);
    p.catch(() => pluginModules.delete(data.module));
  }
  const mod = await pluginModules.get(data.module);
  const fn = mod[data.task];
  if (typeof fn !== "function") throw new Error(`${data.module} has no task ${data.task}`);
  return fn(data, { lib });
}

async function parse(url) {
  if (url.endsWith(".parquet")) {
    return parseParquet(url, await loadParquetWasm());
  }
  return parseNetCDF(url, await loadHdf5());
}

// Same as parse(), but for a buffer handed off by a local file upload rather
// than one fetched from a URL.
async function parseLocal(buffer, filename) {
  if (filename.toLowerCase().endsWith(".parquet")) {
    return parseParquetBuffer(new Uint8Array(buffer), await loadParquetWasm());
  }
  return parseNetCDFBuffer(buffer, await loadHdf5(), filename);
}

// Buffers to hand off when returning a dataset (avoids a structured-clone copy).
function transferListOf(dataset) {
  return VARIABLE_KEYS.map((v) => dataset.matrices[v]?.buffer).filter(Boolean);
}

self.onmessage = async (e) => {
  const { id, type } = e.data;
  // One-shot handoff of the shared compiled wasm module; no reply expected.
  if (type === "initWasm") {
    resolveWasmModule(e.data.module ?? null);
    return;
  }
  try {
    if (type === "plugin") {
      const result = await runPluginTask(e.data);
      self.postMessage({ id, ok: true, result }, transferablesOf(result));
      return;
    }
    if (type === "forcingLayout") {
      self.postMessage({ id, ok: true, result: await scanForcingLayout(e.data.source) });
      return;
    }
    if (type === "forcingRows") {
      const result = await fetchForcingRows(e.data);
      const transfer = Object.values(result.blocks).map((b) => b.buffer);
      self.postMessage({ id, ok: true, result }, transfer);
      return;
    }
    if (type === "nexrad") {
      const result = decodeRecords(e.data.buffer, e.data.ranges, e.data.moment);
      const transfer = result.cuts.flatMap((c) => [c.x.buffer, c.y.buffer, c.z.buffer, c.v.buffer]);
      self.postMessage({ id, ok: true, result }, transfer);
      return;
    }
    if (type === "nwmIds") {
      const result = await readNwmFeatureIds(e.data.url);
      self.postMessage({ id, ok: true, result }, [result.ids.buffer]);
      return;
    }
    if (type === "nwmSizes") {
      self.postMessage({ id, ok: true, result: await readNwmSizes(e.data.url, e.data.variables) });
      return;
    }
    if (type === "nwmHour") {
      const result = await readNwmHour(e.data);
      self.postMessage({ id, ok: true, result }, Object.values(result.values).map((v) => v.buffer));
      return;
    }
    if (type === "retroSeries") {
      const result = await readRetroSeries(e.data, await loadZstd());
      self.postMessage({ id, ok: true, result }, [result.times.buffer, result.values.buffer]);
      return;
    }
    if (type === "rainMeta") {
      self.postMessage({ id, ok: true, result: await readRainMeta(e.data, await loadIcechunk()) });
      return;
    }
    if (type === "rainSizes") {
      self.postMessage({ id, ok: true, result: await readRainSizes(e.data, await loadIcechunk()) });
      return;
    }
    if (type === "rainTile") {
      const result = await readRainTile(e.data, await loadIcechunk());
      self.postMessage({ id, ok: true, result }, [result.values.buffer]);
      return;
    }
    if (type === "gpkg") {
      const { SQL, proj4 } = await loadGpkgLibs();
      self.postMessage({ id, ok: true, result: readGpkg(e.data.buffer, SQL, proj4) });
      return;
    }
    if (type === "usgsCatalog") {
      self.postMessage({ id, ok: true, result: await fetchUsgsCatalog() });
      return;
    }
    if (type === "crosswalk") {
      const [hyparquet, zstd] = await Promise.all([loadHyparquet(), loadZstd()]);
      const result = await readCrosswalk(hyparquet, zstd);
      self.postMessage({ id, ok: true, result }, [result.comids.buffer, result.wbs.buffer]);
      return;
    }
    if (type === "hfIndex") {
      const result = await scanCatchmentIndex(await loadHyparquet());
      self.postMessage({ id, ok: true, result }, [result.nums.buffer, result.rows.buffer]);
      return;
    }
    if (type === "hfIndexRow") {
      self.postMessage({ id, ok: true, result: await readIndexRow(await loadHyparquet(), e.data.row) });
      return;
    }
    if (type === "hucIndex") {
      const [hyparquet, zstd] = await Promise.all([loadHyparquet(), loadZstd()]);
      self.postMessage({ id, ok: true, result: await readHucNames(hyparquet, zstd) });
      return;
    }
    if (type === "hucIndexRow") {
      const [hyparquet, zstd] = await Promise.all([loadHyparquet(), loadZstd()]);
      self.postMessage({ id, ok: true, result: await readHucBounds(hyparquet, zstd, e.data.row) });
      return;
    }
    let dataset;
    if (type === "parse") {
      dataset = await parse(e.data.url);
    } else if (type === "parseLocal") {
      dataset = await parseLocal(e.data.buffer, e.data.filename);
    } else if (type === "merge") {
      dataset = mergeDatasets(e.data.datasets);
    } else {
      throw new Error(`Unknown worker message type: ${type}`);
    }
    const bounds = computeAllBounds(dataset);
    self.postMessage({ id, ok: true, result: { dataset, bounds } }, transferListOf(dataset));
  } catch (error) {
    self.postMessage({ id, ok: false, error: error.message });
  }
};
