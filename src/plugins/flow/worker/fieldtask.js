// ====================================================================
// The DEM worker task (src/dem/dem.worker.js) that builds a flow field:
// the mosaic routed (dem/route.js) and packed for the particles (cells.js).
// Worker-side: pure, no DOM, no map, no state.js.
//
// Request (besides the DEM worker's own fields): `speedModel`, `colorBy`,
// and `buildings` (dem/footprints.js) or null, sent while "Buildings in the
// terrain" is on. Buildings are burned into the mosaic as the map's served
// tiles have them (dem.worker.js), so water is routed round them and the
// particles are drawn on the same surface the 3D terrain shows, roofs
// included. The speed beside and under them still comes from the bare
// ground (a wall isn't a slope to run down).
// Result: { z, x0, y0, w, h, elev, dir, sqrtSlope, acc, outlet, cells,
//   colour, building, speedModel, colorBy, tiles, fallback, failed, ms },
//   arrays transferred; `elev` is the surface (with the buildings); `building` is a
//   Uint8Array(wh), 1 under a building, or null without buildings;
//   `fallback` tiles came from an ancestor, `failed` ones because a fetch
//   failed (worth retrying).
// ====================================================================
import { routeFlow } from "../../../dem/route.js";
import { rasterizeBuildings, raiseBy } from "../../../dem/footprints.js";
import { packFlowCells } from "../cells.js";

// Under and right beside a building, √slope from the bare ground's Horn
// gradient instead of the routed surface's, which has the wall in it.
function bareSlopeNear(sqrtSlope, elev, height, w, h, cellM) {
  const at = (x, y, e0) => {
    const v = elev[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    return v === v ? v : e0;
  };
  // The building cells and their 8 neighbours.
  const near = new Uint8Array(w * h);
  for (let i = 0; i < near.length; i++) {
    if (!(height[i] > 0)) continue;
    const x = i % w;
    const y = (i - x) / w;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) {
      for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) near[yy * w + xx] = 1;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!near[i]) continue;
      const e0 = elev[i] === elev[i] ? elev[i] : 0;
      const m = cellM[y];
      const a = at(x - 1, y - 1, e0), b = at(x, y - 1, e0), c = at(x + 1, y - 1, e0);
      const d = at(x - 1, y, e0), f = at(x + 1, y, e0);
      const g = at(x - 1, y + 1, e0), hh = at(x, y + 1, e0), ii = at(x + 1, y + 1, e0);
      const gx = (c + 2 * f + ii - (a + 2 * d + g)) / (8 * m);
      const gy = (g + 2 * hh + ii - (a + 2 * b + c)) / (8 * m);
      sqrtSlope[i] = Math.sqrt(Math.hypot(gx, gy));
    }
  }
}

// The routing sends the water round a building, but the direction field is
// blended and smoothed (dem/route.js), so beside a wall it still leans into
// it, and on the roof it runs down the ground's slope, right across: a
// particle would ride over the building. So, after routing:
// - on a building, the direction is straight out to its nearest edge (down
//   the gradient of a chamfer distance from the ground), so the roof sheds
//   water and nothing can cross it;
// - on ground beside one, the part of the direction heading into it (toward
//   its building neighbours) is taken out, so water slides along the wall,
//   whichever way it was already leaning.
function steerRound(dir, building, w, h) {
  const n = w * h;
  // Chamfer (3-4) distance to the nearest ground cell, 0 on the ground.
  const BIG = 1 << 30;
  const d = new Int32Array(n);
  for (let i = 0; i < n; i++) d[i] = building[i] ? BIG : 0;
  const relax = (i, j, c) => {
    if (d[j] + c < d[i]) d[i] = d[j] + c;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!d[i]) continue;
      if (x > 0) relax(i, i - 1, 3);
      if (y > 0) {
        relax(i, i - w, 3);
        if (x > 0) relax(i, i - w - 1, 4);
        if (x < w - 1) relax(i, i - w + 1, 4);
      }
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!d[i]) continue;
      if (x < w - 1) relax(i, i + 1, 3);
      if (y < h - 1) {
        relax(i, i + w, 3);
        if (x < w - 1) relax(i, i + w + 1, 4);
        if (x > 0) relax(i, i + w - 1, 4);
      }
    }
  }
  // A building cut by the grid edge has no ground on that side: count
  // past the edge as ground, so it drains off the field there.
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (building[i]) {
        const gx = at(x + 1, y) - at(x - 1, y);
        const gy = at(x, y + 1) - at(x, y - 1);
        const len = Math.hypot(gx, gy);
        // On a ridge of the distance (a narrow building's middle) the
        // routed direction stays.
        if (len > 0) {
          dir[2 * i] = -gx / len;
          dir[2 * i + 1] = -gy / len;
        }
        continue;
      }
      // Ground: the unit vector toward its building neighbours, if any.
      let mx = 0;
      let my = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if ((dx || dy) && xx >= 0 && yy >= 0 && xx < w && yy < h && building[yy * w + xx]) {
            const l = Math.hypot(dx, dy);
            mx += dx / l;
            my += dy / l;
          }
        }
      }
      const ml = Math.hypot(mx, my);
      if (!ml) continue;
      mx /= ml;
      my /= ml;
      let vx = dir[2 * i];
      let vy = dir[2 * i + 1];
      const into = vx * mx + vy * my;
      if (into <= 0) continue;
      vx -= into * mx;
      vy -= into * my;
      let vl = Math.hypot(vx, vy);
      if (vl < 0.1) {
        // Head-on: along the wall, on the side it leant to (either if none).
        const s = vx * -my + vy * mx >= 0 ? 1 : -1;
        vx = -my * s;
        vy = mx * s;
        vl = 1;
      }
      dir[2 * i] = vx / vl;
      dir[2 * i + 1] = vy / vl;
    }
  }
}

export async function field(req, dem) {
  const t0 = performance.now();
  const { z, x0, y0, w, h, tileSize, speedModel, colorBy, buildings } = req;
  const mosaic = await dem.mosaic();
  if (!mosaic) return null;
  const { elev, ...counts } = mosaic;
  const cellM = dem.rowMetres(z, y0, h, tileSize);
  const height = buildings ? rasterizeBuildings(buildings, w, h) : null;
  // The surface the map shows: the ground (with its edits) and the
  // buildings, as dem.worker.js serves the tiles.
  const surface = height ? raiseBy(elev.slice(), height) : elev;
  const routed = routeFlow(surface, w, h, cellM);
  let building = null;
  if (height) {
    // Under a building: at least half the cell (a wall's edge cells are
    // ramps, footprints.js).
    building = height.solid;
    bareSlopeNear(routed.sqrtSlope, elev, height, w, h, cellM);
    steerRound(routed.dir, building, w, h);
  }
  const packed = packFlowCells({ w, h, elev: surface, ...routed }, speedModel, colorBy);
  return {
    z, x0, y0, w, h, elev: surface, ...routed, ...packed, building, speedModel, colorBy, ...counts,
    ms: Math.round(performance.now() - t0),
  };
}
