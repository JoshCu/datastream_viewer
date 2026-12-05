// ====================================================================
// The DEM worker task (src/dem/dem.worker.js) that computes HAND for flood
// mapping (hand.js): the mosaic with the NWM flowlines burned in.
// Worker-side: pure, no DOM, no map, no state.js.
//
// Request (besides the DEM worker's own fields): `lines`, the reaches to
// burn in, in grid cells (see burnLines in hand.js), and `buildings`
// (dem/footprints.js) or null: obstacles added to the ground for the
// routing and HAND.
// Result: { z, x0, y0, w, h, hand, reach, preview, tiles, fallback, failed,
//   ms }, hand / reach transferred, and with buildings also hand.js's
//   buildingEdges() (bStart, bReach, bHand, bDrain, bGround: the ground
//   round each building, in the request's polygon order). A big field first
//   gets a `preview: true` reply at half resolution (z − 1, possibly
//   half-cell x0 / y0), then the full one.
// ====================================================================
import { burnLines, computeHand, buildingEdges } from "../hand.js";
import { rasterizeBuildings, raiseBy } from "../../../dem/footprints.js";

// Above this many cells, a HAND request first gets a half-resolution answer
// from the same mosaic (a quarter of the cells, so ~a quarter of the
// routing time, and no extra tiles), then the full one.
const HAND_PREVIEW_CELLS = 1_500_000;

// The mosaic averaged over 2×2 blocks (ignoring no-data cells), and the
// lines scaled to match.
function halve(elev, w, h, lines) {
  const cw = w >> 1;
  const ch = h >> 1;
  const out = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = 2 * y * w + 2 * x;
      let sum = 0;
      let k = 0;
      for (const v of [elev[i], elev[i + 1], elev[i + w], elev[i + w + 1]]) {
        if (v === v) {
          sum += v;
          k++;
        }
      }
      out[y * cw + x] = k ? sum / k : NaN;
    }
  }
  const xy = lines.xy.map((v) => v / 2);
  return { elev: out, w: cw, h: ch, lines: { ...lines, xy } };
}

// HAND over `elev` (w × h), with the buildings (their coordinates scaled by
// k to this grid) as obstacles if there are any.
function handOver(elev, w, h, lines, buildings, k) {
  const burn = burnLines(lines, w, h);
  if (!buildings) return computeHand(elev, w, h, burn);
  const { height, owner } = rasterizeBuildings(buildings, w, h, k);
  const { hand, reach } = computeHand(raiseBy(elev, height), w, h, burn);
  return { hand, reach, ...buildingEdges(buildings, k, elev, height, owner, hand, reach, w, h) };
}

// The preview, if any, goes out through dem.reply; a request superseded
// meanwhile isn't finished.
export async function hand(req, dem) {
  const t0 = performance.now();
  const { z, x0, y0, w, h, lines, buildings } = req;
  const mosaic = await dem.mosaic();
  if (!mosaic) return null;
  const { elev, ...counts } = mosaic;
  if (w * h > HAND_PREVIEW_CELLS && z > 0) {
    const c = halve(elev, w, h, lines);
    const out = handOver(c.elev, c.w, c.h, c.lines, buildings, 0.5);
    // Half-cell origins are fine: the field's corners are computed from them.
    dem.reply({
      z: z - 1, x0: x0 / 2, y0: y0 / 2, w: c.w, h: c.h, ...out, preview: true, ...counts,
      ms: Math.round(performance.now() - t0),
    });
    // Let a newer request's message in before the full-resolution pass.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (dem.stale()) return null;
  }
  const out = handOver(elev, w, h, lines, buildings, 1);
  return { z, x0, y0, w, h, ...out, ...counts, ms: Math.round(performance.now() - t0) };
}
