// ====================================================================
// Building footprints on a DEM grid: how "Buildings in the terrain"
// (dem/buildings.js) burns them into the DEM. Worker-side: pure, imports
// nothing. The DEM worker uses it for both the map's served tiles
// (dem.worker.js's `tile`) and the task modules' mosaics (flow's field,
// flood's HAND), so the two rasterize the same footprints identically.
//
// The main thread collects the footprints from the basemap's vector tiles
// (dem/buildings.js) and sends them as `buildings`:
//   polys   Int32Array(nPoly + 1)  polygon p's rings are [polys[p], polys[p+1])
//   rings   Int32Array(nRing + 1)  ring r's points are [rings[r], rings[r+1]);
//                                  each polygon's first ring is its outline,
//                                  the rest its holes
//   xy      Float32Array           x, y pairs in grid cells of the request's
//                                  box or tile (cell centres at +0.5)
//   height  Float32Array(nPoly)    metres above the ground
//
// The heights are added on top of the ground and its terrain edits, never
// written into an edit.
// ====================================================================

// Sub-rows sampled per grid row for a wall's coverage.
const SUB = 4;

// Each polygon's cells take its height times the fraction of the cell it
// covers (even-odd over its rings; SUB sub-rows per row, exact spans along
// each), the taller where two overlap. So a wall that isn't on the grid's
// lines is a one-cell ramp rather than a staircase, which the 3D terrain
// and the colour relief draw as a sawtooth. `k` scales the coordinates (0.5
// for a half-resolution grid). Returns Float32Array(wh), metres, 0 off
// every building, with `.solid`: Uint8Array(wh), 1 where a building covers
// at least half the cell (what's "under a building" for the flow field).
export function rasterizeBuildings(b, w, h, k = 1) {
  const height = new Float32Array(w * h);
  const solid = new Uint8Array(w * h);
  const cover = new Float32Array(w); // one polygon's coverage of one row
  const { polys, rings, xy } = b;
  const xs = [];
  for (let p = 0; p < polys.length - 1; p++) {
    const H = b.height[p];
    if (!(H > 0)) continue;
    const pa = rings[polys[p]];
    const pb = rings[polys[p + 1]];
    let ymin = Infinity;
    let ymax = -Infinity;
    for (let q = pa; q < pb; q++) {
      const y = xy[2 * q + 1] * k;
      if (y < ymin) ymin = y;
      if (y > ymax) ymax = y;
    }
    const r0 = Math.max(0, Math.floor(ymin));
    const r1 = Math.min(h - 1, Math.ceil(ymax) - 1);
    for (let row = r0; row <= r1; row++) {
      let lo = w;
      let hi = -1;
      for (let s = 0; s < SUB; s++) {
        const yc = row + (s + 0.5) / SUB;
        xs.length = 0;
        for (let r = polys[p]; r < polys[p + 1]; r++) {
          const a = rings[r];
          const e = rings[r + 1];
          for (let q = a; q < e; q++) {
            // The closing edge too; a ring that repeats its first point just
            // adds an empty one.
            const q2 = q + 1 < e ? q + 1 : a;
            const ya = xy[2 * q + 1] * k;
            const yb = xy[2 * q2 + 1] * k;
            if (ya <= yc !== yb <= yc) {
              const xa = xy[2 * q] * k;
              const xb = xy[2 * q2] * k;
              xs.push(xa + ((yc - ya) / (yb - ya)) * (xb - xa));
            }
          }
        }
        if (xs.length < 2) continue;
        xs.sort((u, v) => u - v);
        for (let i = 0; i + 1 < xs.length; i += 2) {
          const a = Math.max(0, xs[i]);
          const e = Math.min(w, xs[i + 1]);
          if (!(e > a)) continue;
          const c0 = Math.floor(a);
          const c1 = Math.min(w - 1, Math.ceil(e) - 1);
          if (c0 < lo) lo = c0;
          if (c1 > hi) hi = c1;
          for (let c = c0; c <= c1; c++) cover[c] += (Math.min(e, c + 1) - Math.max(a, c)) / SUB;
        }
      }
      for (let c = lo; c <= hi; c++) {
        const f = Math.min(1, cover[c]);
        cover[c] = 0;
        const j = row * w + c;
        if (H * f > height[j]) height[j] = H * f;
        if (f >= 0.5) solid[j] = 1;
      }
    }
  }
  height.solid = solid;
  return height;
}

// Add `height` to `elev` in place. No-data stays no-data.
export function raiseBy(elev, height) {
  for (let i = 0; i < elev.length; i++) if (height[i] > 0) elev[i] += height[i];
  return elev;
}
