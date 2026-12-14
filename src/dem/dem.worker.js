// ====================================================================
// The DEM worker: the map's raster-dem tiles → mosaics (mosaic.js), with the
// terrain edits added, for task modules to route; and the edited map tiles
// themselves (dem/terrain.js's `flowdem://` protocol), with the terrain
// edits and the buildings (footprints.js) burned in.
//
// It fetches the same tile URLs as the map's raster-dem source, so after
// MapLibre has shown an area these come from the HTTP cache, and keeps the
// decoded tiles in an LRU. Each user starts its own instance (newDemWorker
// in dem/source.js), so a long routing in one (flood's HAND) never holds up
// another (the particle field, the map's edited tiles).
//
// Task modules: what to do with a mosaic lives with whoever wants it (flow's
// `field` in plugins/flow/worker/fieldtask.js, flood's `hand` in
// plugins/flood/worker/handtask.js). The worker import()s the module by
// URL once and calls its export named by `task` as `fn(request, dem)`,
// where `dem` is
//   mosaic()        the request's mosaic: { elev, tiles, fallback, failed },
//                   or null once superseded (see mosaic.js)
//   rowMetres(z, y0, h, tileSize)  metres per pixel on each row
//   stale()         a newer epoch has arrived: stop and return null
//   reply(result)   an early answer (a preview); the request stays open
// and returns its result, or null to send nothing. Task modules follow the
// worker-side rules: pure, no DOM, no map, no state.js.
//
// Protocol (main → worker):
//   { type: "cancel", epoch }  drop anything older than `epoch`
//   { type: "task", module, task, epoch, id, z, x0, y0, w, h, url, encoding,
//     tileSize, deltas, ... }
//       Run `task` from `module` (a URL) over global pixels [x0, x0+w) ×
//       [y0, y0+h) at zoom z (pixels of the source's tileSize tiles). `url`
//       is the source's tile template ({z}/{x}/{y}); `deltas` are the terrain
//       edits over the box (dem/deltas.js), added to the mosaic. Anything
//       else in the message is the task's own. Both tasks take an optional
//       `buildings` (footprints.js: the basemap's building footprints over
//       the box, from buildings.js on the main thread, sent while
//       "Buildings in the terrain" is on), which they rasterize with
//       footprints.js and add to the mosaic, as `tile` does to a map tile,
//       so they route the surface the map shows. Building heights never
//       reach a terrain edit.
//   { type: "deltas", deltas: [{ key, scale, x0, y0, size, d }] }  set/replace
//   { type: "clear" }                                             drop all
//   { type: "tile", id, url, encoding, z, x, y, tileSize, buildings }
//       One map tile (the source's own URL), with the deltas held here
//       added, then `buildings` (footprints.js, in cells of the tile at
//       tileSize px, or null) on top, re-encoded as PNG.
// Replies (worker → main):
//   { type: <task>, epoch, id, result }  every typed array at the top level
//     of `result` is transferred
//   { type: "error", epoch, id, error }
//   { type: "tile", id, data }    PNG bytes (transferred)
//   { type: "tile", id, status }  no tile there (404), as the source answered
//   { type: "tile", id, error }
// Any task or cancel message moves the epoch on, so a request whose epoch is
// no longer the latest is dropped after its tiles load, before the
// (expensive) routing.
// ====================================================================
import { buildMosaic, getTile, rowMetres } from "./mosaic.js";
import { applyDeltas, deltaOverlaps, encodeDem, encodePng } from "./deltas.js";
import { rasterizeBuildings, raiseBy } from "./footprints.js";

let latestEpoch = -1;
const modules = new Map(); // url -> Promise<module>
const deltas = new Map(); // key -> delta, for the map's tiles

function taskModule(url) {
  let p = modules.get(url);
  if (!p) {
    p = import(url);
    modules.set(url, p);
    p.catch(() => modules.delete(url));
  }
  return p;
}

// The distinct buffers behind `result`'s top-level typed arrays.
function transfers(result) {
  const out = new Set();
  for (const v of Object.values(result)) if (ArrayBuffer.isView(v)) out.add(v.buffer);
  return [...out];
}

async function runTask(data) {
  const mod = await taskModule(data.module);
  const fn = mod[data.task];
  if (typeof fn !== "function") throw new Error(`DEM task ${data.task} not found in ${data.module}`);
  const stale = () => data.epoch !== latestEpoch;
  const reply = (result) =>
    self.postMessage({ type: data.task, epoch: data.epoch, id: data.id, result }, transfers(result));
  const dem = { mosaic: () => buildMosaic(data, stale), rowMetres, stale, reply };
  const result = await fn(data, dem);
  if (result) reply(result);
}

// A map tile with the edits over it, and the buildings on top.
async function editedTile({ url, encoding, z, x, y, tileSize, buildings }) {
  const t = await getTile(url, encoding);
  if (!t) return null;
  const { dim } = t;
  const scale = dim * 2 ** z;
  const over = [...deltas.values()].filter((d) => deltaOverlaps(d, scale, x * dim, y * dim, dim, dim));
  const elev = t.elev.slice();
  applyDeltas(elev, scale, x * dim, y * dim, dim, dim, over);
  // The footprints are in cells of a tileSize tile; a tile decoded at
  // another size is the same ground, so they're scaled to it.
  if (buildings) raiseBy(elev, rasterizeBuildings(buildings, dim, dim, dim / (tileSize || dim)));
  return encodePng(encodeDem(elev, encoding), dim, dim);
}

self.onmessage = async ({ data }) => {
  switch (data.type) {
    case "deltas":
      for (const d of data.deltas) deltas.set(d.key, d);
      return;
    case "clear":
      deltas.clear();
      return;
    case "tile":
      try {
        const png = await editedTile(data);
        if (png) self.postMessage({ type: "tile", id: data.id, data: png.buffer }, [png.buffer]);
        else self.postMessage({ type: "tile", id: data.id, status: 404 });
      } catch (err) {
        self.postMessage({ type: "tile", id: data.id, error: String(err?.message ?? err) });
      }
      return;
  }
  // "cancel" only moves the epoch on, so a build in flight is dropped before
  // its routing.
  latestEpoch = Math.max(latestEpoch, data.epoch);
  if (data.type !== "task") return;
  try {
    await runTask(data);
  } catch (err) {
    self.postMessage({ type: "error", epoch: data.epoch, id: data.id, error: String(err?.message ?? err) });
  }
};
