// ====================================================================
// Forcing file access over byte ranges (worker-side, pure).
//
// A forcing file's variables are contiguous (catchment × time) matrices, so
// once the layout is known (readForcingLayout, on hdf5.js) any set of
// catchment rows is a handful of HTTP Range requests: sort the rows, merge
// near neighbours into one request (ranges.js), fetch every (variable, run)
// concurrently and decode straight out of the response bytes.
//
// A source is { url } (fetched with Range requests; anything but a 206 is an
// error) or { file } (a dropped File, read with Blob.slice), so a local file
// goes through exactly the same path as one on S3.
// ====================================================================
import { FILL_VALUE } from "../../../config.js";
import { UNDEFINED, createBlockReader, readRootDatasets, readVlenStrings, unsupported } from "../../../data/workers/hdf5.js";
import { planRuns, rangeFetcher } from "../../../data/workers/ranges.js";
import { FORCING_FETCH_CONCURRENCY, FORCING_TIME_VAR } from "../constants.js";

// ---- Layout -----------------------------------------------------------

const ID_VAR = "ids";

// Layout of a forcing file: the ordered catchment ids and, for every 2-D
// variable with one row per catchment that is stored contiguously and
// unfiltered, its byte offset, shape and dtype (the same shape as
// fetch_forcings.py's scan_metadata()). Variables that fail those checks are
// listed in `skipped` rather than silently trusted.
//
// `prime(offset, length)` (optional, see createBlockReader) lets the reader
// fetch the id strings' region in one request once it knows where it ends.
export async function readForcingLayout(read, { prime } = {}) {
  const root = await readRootDatasets(read);
  const { ctx } = root;
  const datasets = Object.entries(root.datasets).map(([name, ds]) => ({ name, ds }));
  const idEntry = datasets.find((d) => d.name === ID_VAR);
  if (!idEntry?.ds) throw new Error(`Forcing file has no "${ID_VAR}" variable`);
  const idDs = idEntry.ds;
  if (idDs.dtype !== "vlen-str" || !idDs.layout || idDs.layout.addr === UNDEFINED) {
    throw unsupported(`"${ID_VAR}" is not a contiguous string array`);
  }
  const ncat = idDs.shape[0];
  // The id pointers and the global heap holding the strings sit between the
  // ids variable and the first data block: fetch that span in one go rather
  // than collection by collection.
  const dataStarts = datasets
    .filter((d) => d.ds?.layout && d.ds.layout.addr !== UNDEFINED && d.ds.layout.addr > idDs.layout.addr)
    .map((d) => d.ds.layout.addr);
  if (prime && dataStarts.length) {
    await prime(idDs.layout.addr, Math.min(...dataStarts) - idDs.layout.addr);
  }
  const ids = await readVlenStrings(read, ctx, idDs.layout.addr, ncat);

  const variables = {};
  const skipped = [];
  for (const { name, ds } of datasets) {
    if (!ds || name === ID_VAR) continue;
    const usable =
      ds.layout &&
      ds.layout.addr !== UNDEFINED &&
      !ds.filtered &&
      /^[<>][fiu]\d$/.test(ds.dtype ?? "") &&
      ds.shape.length === 2 &&
      ds.shape[0] === ncat;
    if (usable) {
      variables[name] = { offset: ds.layout.addr, shape: ds.shape, dtype: ds.dtype };
    } else if (ds.shape.length === 2) {
      skipped.push(name);
    }
  }
  return { ids, variables, skipped };
}

// Layout of a forcing file: ordered ids plus each variable's offset, shape
// and dtype. See readForcingLayout.
// The forcing writer puts the superblock, group structure, id pointers and
// id strings ahead of the first variable (about 60 bytes per catchment), so
// one opening read covers most of the scan for a typical VPU.
const PRIME_BYTES = 1024 * 1024;

export async function scanForcingLayout(source) {
  const reader = createBlockReader(rangeFetcher(source));
  await reader.prime(0, PRIME_BYTES);
  const layout = await readForcingLayout(reader.read, { prime: reader.prime });
  return { ...layout, stats: reader.stats() };
}

function itemReader(dtype) {
  const m = /^([<>])([fiu])(\d)$/.exec(dtype);
  if (!m) throw new Error(`Unsupported forcing dtype ${dtype}`);
  const little = m[1] === "<";
  const size = Number(m[3]);
  const kind = m[2] + size;
  const get = {
    f8: (dv, o) => dv.getFloat64(o, little),
    f4: (dv, o) => dv.getFloat32(o, little),
    i4: (dv, o) => dv.getInt32(o, little),
    i2: (dv, o) => dv.getInt16(o, little),
    u4: (dv, o) => dv.getUint32(o, little),
    u2: (dv, o) => dv.getUint16(o, little),
  }[kind];
  if (!get) throw new Error(`Unsupported forcing dtype ${dtype}`);
  return { size, get };
}

async function mapLimit(items, limit, fn) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  });
  await Promise.all(lanes);
}

// Fetch `rows` (sorted, unique Int32Array of file rows) of every variable in
// `variables` ({ name: { offset, shape, dtype } }). Returns
//   { rows, nTimes, blocks: { name: Float32Array(rows.length * nTimes) },
//     time: Float64Array | null, stats }
// blocks are row-major in `rows` order, with NaN mapped to the fill value.
// With `withTime`, `time` is the first requested row's Time series (epoch
// seconds, kept in float64 — float32 would round it to minutes).
export async function fetchForcingRows({ source, variables, rows, withTime }) {
  const fetchRange = rangeFetcher(source);
  const names = Object.keys(variables).filter((n) => n !== FORCING_TIME_VAR);
  const nTimes = variables[names[0]].shape[1];
  const n = rows.length;
  let requests = 0;
  let bytes = 0;

  const blocks = {};
  const jobs = [];
  for (const name of names) {
    const v = variables[name];
    if (v.shape[1] !== nTimes) throw new Error(`${name} has ${v.shape[1]} steps, expected ${nTimes}`);
    const item = itemReader(v.dtype);
    const rowBytes = nTimes * item.size;
    blocks[name] = new Float32Array(n * nTimes);
    // Index into `rows` of each run's first row, so decoding can walk the
    // requested rows inside the run without searching.
    let k = 0;
    for (const [r0, r1] of planRuns(rows, rowBytes).runs) {
      jobs.push({ name, v, item, rowBytes, r0, r1, k });
      while (k < n && rows[k] <= r1) k++;
    }
  }

  await mapLimit(jobs, FORCING_FETCH_CONCURRENCY, async (job) => {
    const { name, v, item, rowBytes, r0, r1 } = job;
    const start = v.offset + r0 * rowBytes;
    const buf = await fetchRange(start, v.offset + (r1 + 1) * rowBytes - 1);
    requests++;
    bytes += buf.byteLength;
    if (buf.byteLength !== (r1 - r0 + 1) * rowBytes) {
      throw new Error(`${name}: short read (${buf.byteLength} of ${(r1 - r0 + 1) * rowBytes} bytes)`);
    }
    const dv = new DataView(buf);
    const out = blocks[name];
    for (let k = job.k; k < n && rows[k] <= r1; k++) {
      const src = (rows[k] - r0) * rowBytes;
      const dst = k * nTimes;
      for (let t = 0; t < nTimes; t++) {
        const x = item.get(dv, src + t * item.size);
        out[dst + t] = Number.isNaN(x) ? FILL_VALUE : x;
      }
    }
  });

  let time = null;
  const tv = variables[FORCING_TIME_VAR];
  if (withTime && tv) {
    const item = itemReader(tv.dtype);
    const rowBytes = tv.shape[1] * item.size;
    const start = tv.offset + rows[0] * rowBytes;
    const dv = new DataView(await fetchRange(start, start + rowBytes - 1));
    requests++;
    bytes += rowBytes;
    time = new Float64Array(tv.shape[1]);
    for (let t = 0; t < time.length; t++) time[t] = item.get(dv, t * item.size);
  }

  return { rows, nTimes, blocks, time, stats: { requests, bytes } };
}

// ---- The plugin's worker tasks (ctx.worker.run) --------------------------

export const layout = ({ source }) => scanForcingLayout(source);
export const rows = (msg) => fetchForcingRows(msg);
