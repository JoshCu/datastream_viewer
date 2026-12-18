// ====================================================================
// The DEM worker tasks (src/dem/dem.worker.js) of the TWI plugin, over one
// mosaic (twi.js). Worker-side: pure, no DOM, no map, no state.js.
// Buildings aren't burned in: TWI is a property of the ground.
//
// `twi`: values per catchment. Request (besides the DEM worker's own
//   fields): `ids` Float64Array(K), the catchments' feature ids, and their
//   polygons packed as rasterizeCatchments takes them (`polyCatch`,
//   `polyRings`, `ringStart`, `coords`, in cells of the box). Each
//   catchment is routed on its own, so its value doesn't depend on the box.
//   Result: { ids, cells, mean, std, p10, p50, p90, z, tiles, fallback,
//   failed, ms }.
//
// `field`: cell values over the view, all the land routed as one (water:
//   no data, or at or below 0 m outside any catchment). With catchments
//   (`ids` and polygons as above, else ids is empty), also each cell's place
//   in its own catchment. Result: { z, x0, y0, w, h, twi, label, pct, lo,
//   hi, ids, tiles, fallback, failed, ms }; `label` Int32Array(wh)
//   catchment index + 1 (or null), `pct`, `lo`, `hi` as withinCatchment's
//   (or null).
//
// Arrays are transferred.
// ====================================================================
import { rasterizeCatchments, cellTwi, catchmentStats, withinCatchment } from "./twi.js";

const polysOf = (req) => ({
  polyCatch: req.polyCatch,
  polyRings: req.polyRings,
  ringStart: req.ringStart,
  coords: req.coords,
});

export async function twi(req, dem) {
  const t0 = performance.now();
  const { z, y0, w, h, tileSize, ids } = req;
  const mosaic = await dem.mosaic();
  if (!mosaic) return null;
  const { elev, tiles, fallback, failed } = mosaic;
  const label = rasterizeCatchments(polysOf(req), ids.length, w, h);
  if (dem.stale()) return null;
  const cellM = dem.rowMetres(z, y0, h, tileSize);
  const grid = cellTwi(elev, w, h, cellM, label);
  const stats = catchmentStats(grid, label, ids.length);
  return { ids, ...stats, z, tiles, fallback, failed, ms: Math.round(performance.now() - t0) };
}

export async function field(req, dem) {
  const t0 = performance.now();
  const { z, x0, y0, w, h, tileSize, ids } = req;
  const mosaic = await dem.mosaic();
  if (!mosaic) return null;
  const { elev, tiles, fallback, failed } = mosaic;
  const K = ids.length;
  const label = K ? rasterizeCatchments(polysOf(req), K, w, h) : null;
  if (dem.stale()) return null;
  const route = new Int32Array(w * h);
  for (let i = 0; i < route.length; i++) route[i] = elev[i] > 0 || (label && label[i] > 0) ? 1 : 0;
  const cellM = dem.rowMetres(z, y0, h, tileSize);
  const grid = cellTwi(elev, w, h, cellM, route);
  if (dem.stale()) return null;
  const within = label ? withinCatchment(grid, label, K) : { pct: null, lo: null, hi: null };
  return {
    z, x0, y0, w, h, twi: grid, label, ...within, ids, tiles, fallback, failed,
    ms: Math.round(performance.now() - t0),
  };
}
