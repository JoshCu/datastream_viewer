// ====================================================================
// The DEM worker task (src/dem/dem.worker.js) that computes HAND for flood
// mapping (hand.js): the mosaic with the NWM flowlines burned in.
// Worker-side: pure, no DOM, no map, no state.js.
//
// Request (besides the DEM worker's own fields): `lines`, the reaches to
// burn in, in grid cells (see burnLines in hand.js), and `buildings`
// (dem/footprints.js) or null, sent while "Buildings in the terrain" is on:
// burned into the mosaic as the map's served tiles have them
// (dem.worker.js), so water routes round them and a footprint's HAND is
// its roof's (it floods only once the water is over the roof).
// Result: { z, x0, y0, w, h, hand, reach, preview, tiles, fallback, failed,
//   ms }, hand / reach transferred. A big field first gets a
//   `preview: true` reply at half resolution (z − 1, possibly half-cell
//   x0 / y0), then the full one.
// ====================================================================
import { burnLines, computeHand } from "../hand.js";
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

// HAND over `elev` (w × h, its own array: the buildings are added in
// place), with the buildings (their coordinates scaled by k to this grid)
// burned in if there are any. The preview rasterizes them at its own
// resolution rather than averaging them, so its walls keep their height.
function handOver(elev, w, h, lines, buildings, k) {
  if (buildings) raiseBy(elev, rasterizeBuildings(buildings, w, h, k));
  return computeHand(elev, w, h, burnLines(lines, w, h));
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
