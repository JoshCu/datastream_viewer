// ====================================================================
// The DEM worker task (src/dem/dem.worker.js) that builds a flow field:
// the mosaic routed (dem/route.js) and packed for the particles (cells.js).
// Worker-side: pure, no DOM, no map, no state.js.
//
// Request (besides the DEM worker's own fields): `speedModel`, `colorBy`.
// Result: { z, x0, y0, w, h, elev, dir, sqrtSlope, acc, outlet, cells,
//   colour, speedModel, colorBy, tiles, fallback, failed, ms }, arrays
//   transferred; `fallback` tiles came from an ancestor, `failed` ones
//   because a fetch failed (worth retrying).
// ====================================================================
import { routeFlow } from "../../../dem/route.js";
import { packFlowCells } from "../cells.js";

export async function field(req, dem) {
  const t0 = performance.now();
  const { z, x0, y0, w, h, tileSize, speedModel, colorBy } = req;
  const mosaic = await dem.mosaic();
  if (!mosaic) return null;
  const { elev, ...counts } = mosaic;
  const routed = routeFlow(elev, w, h, dem.rowMetres(z, y0, h, tileSize));
  const packed = packFlowCells({ w, h, elev, ...routed }, speedModel, colorBy);
  return {
    z, x0, y0, w, h, elev, ...routed, ...packed, speedModel, colorBy, ...counts,
    ms: Math.round(performance.now() - t0),
  };
}
