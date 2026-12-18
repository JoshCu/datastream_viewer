// ====================================================================
// Topographic wetness index over one DEM mosaic. Worker-side: pure, no
// DOM, no map, no state.js. twitask.js runs it in a DEM worker; scripts
// can run it on any grid.
//
//   TWI = ln(a / tan β)
//
// a is the specific catchment area (upslope area per unit contour width,
// m), tan β the local slope. Water routes only among cells of the same
// **route label** (`route`, 0 = not routed: water, no data, off the
// catchments): the per-catchment values route each catchment on its own;
// the view field routes all the land as one.
//
// 1. Pits and flats are filled (Priority-Flood + ε, Barnes et al. 2014)
//    within each label, seeded from the label's boundary: cells beside
//    another label, a non-routed cell, or the grid edge. So a catchment's
//    filled surface depends only on its own ground, not on the box it was
//    computed in (dem/route.js's drainageTree floods the whole box from
//    its edge, and treats ground at or below 0 m as sea; neither suits).
// 2. Upslope area is spread by multiple flow directions (Quinn et al.
//    1991 / Freeman 1991: to every lower neighbour of the same label,
//    weighted by (drop / distance)^MFD_EXPONENT × its contour length), in
//    topological (Kahn) order.
// 3. tan β is the Horn gradient of the filled surface (the raw ground for
//    neighbours of another label, which is the same whatever the box),
//    floored at MIN_TAN.
// ====================================================================

// Flow partition exponent on the slope (Freeman's 1.1).
const MFD_EXPONENT = 1.1;
// Contour length (in cells) across which a cell drains to a cardinal or a
// diagonal neighbour (Quinn et al. 1991).
const CONTOUR_CARDINAL = 0.5;
const CONTOUR_DIAGONAL = 0.354;
// Slope floor (m/m), so a flat's TWI is large but finite.
export const MIN_TAN = 0.001;
// Rise per cell across a filled flat (metres; float64, so it isn't lost).
const FLAT_EPSILON_M = 1e-5;

const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DY = [0, 1, 1, 1, 0, -1, -1, -1];
const DIST = Float64Array.of(1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2);
const CONTOUR = Float64Array.of(
  CONTOUR_CARDINAL, CONTOUR_DIAGONAL, CONTOUR_CARDINAL, CONTOUR_DIAGONAL,
  CONTOUR_CARDINAL, CONTOUR_DIAGONAL, CONTOUR_CARDINAL, CONTOUR_DIAGONAL,
);

// Label cells whose centres fall inside the polygons. `polys` is packed:
//   polyCatch Int32Array(P)    the catchment index (0-based) of each polygon
//   polyRings Int32Array(P+1)  ring offsets into ringStart, per polygon
//   ringStart Int32Array(R+1)  point offsets into coords, per ring
//   coords    Float64Array(2N) x, y in cells of the grid (x right, y down,
//                              the grid's top-left corner at 0, 0)
// Each polygon is filled even-odd on its own rings, so overlapping pieces
// of one catchment (tile buffers) don't cancel. A catchment none of whose
// cell centres is inside (smaller than a cell) takes the cell under the
// middle of its pieces from its neighbour, so it still gets a value.
// Returns Int32Array(w*h) of catchment index + 1.
export function rasterizeCatchments(polys, nCatch, w, h) {
  const { polyCatch, polyRings, ringStart, coords } = polys;
  const label = new Int32Array(w * h);
  const xs = [];
  const got = new Uint8Array(nCatch);
  const bx0 = new Float64Array(nCatch).fill(Infinity);
  const by0 = new Float64Array(nCatch).fill(Infinity);
  const bx1 = new Float64Array(nCatch).fill(-Infinity);
  const by1 = new Float64Array(nCatch).fill(-Infinity);
  for (let p = 0; p < polyCatch.length; p++) {
    const c = polyCatch[p];
    const r0 = polyRings[p];
    const r1 = polyRings[p + 1];
    let top = Infinity;
    let bot = -Infinity;
    for (let r = r0; r < r1; r++) {
      for (let k = ringStart[r]; k < ringStart[r + 1]; k++) {
        const x = coords[2 * k];
        const y = coords[2 * k + 1];
        if (y < top) top = y;
        if (y > bot) bot = y;
        if (x < bx0[c]) bx0[c] = x;
        if (x > bx1[c]) bx1[c] = x;
        if (y < by0[c]) by0[c] = y;
        if (y > by1[c]) by1[c] = y;
      }
    }
    // Rows whose centre (row + 0.5) is within [top, bot].
    const ya = Math.max(0, Math.ceil(top - 0.5));
    const yb = Math.min(h - 1, Math.floor(bot - 0.5));
    for (let row = ya; row <= yb; row++) {
      const yc = row + 0.5;
      xs.length = 0;
      for (let r = r0; r < r1; r++) {
        const s = ringStart[r];
        const e = ringStart[r + 1];
        for (let k = s, j = e - 1; k < e; j = k++) {
          const y1 = coords[2 * j + 1];
          const y2 = coords[2 * k + 1];
          if (y1 > yc !== y2 > yc) {
            const x1 = coords[2 * j];
            const x2 = coords[2 * k];
            xs.push(x1 + ((yc - y1) / (y2 - y1)) * (x2 - x1));
          }
        }
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      const base = row * w;
      for (let k = 0; k + 1 < xs.length; k += 2) {
        // Columns whose centre (col + 0.5) is within [xs[k], xs[k+1]).
        const xa = Math.max(0, Math.ceil(xs[k] - 0.5));
        const xb = Math.min(w - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
        for (let col = xa; col <= xb; col++) label[base + col] = c + 1;
        if (xb >= xa) got[c] = 1;
      }
    }
  }
  for (let c = 0; c < nCatch; c++) {
    if (got[c] || !(bx1[c] >= bx0[c])) continue;
    const col = Math.floor((bx0[c] + bx1[c]) / 2);
    const row = Math.floor((by0[c] + by1[c]) / 2);
    if (col < 0 || row < 0 || col >= w || row >= h) continue;
    label[row * w + col] = c + 1;
  }
  return label;
}

// The filled surface: Float64Array(w*h), NaN where a cell isn't routed
// (route 0 or no elevation). See step 1 above.
export function fillWithin(elev, route, w, h) {
  const n = w * h;
  const filled = new Float64Array(n).fill(NaN);
  const land = (i) => route[i] > 0 && elev[i] === elev[i];
  // A binary min-heap of cells keyed by filled level, and the FIFO of
  // cells raised inside a pit (each cell enters one of them, once).
  const heap = new Int32Array(n);
  let size = 0;
  const push = (c) => {
    let k = size++;
    const key = filled[c];
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (filled[heap[p]] <= key) break;
      heap[k] = heap[p];
      k = p;
    }
    heap[k] = c;
  };
  const pop = () => {
    const top = heap[0];
    const last = heap[--size];
    const key = filled[last];
    let k = 0;
    for (;;) {
      let child = 2 * k + 1;
      if (child >= size) break;
      if (child + 1 < size && filled[heap[child + 1]] < filled[heap[child]]) child++;
      if (filled[heap[child]] >= key) break;
      heap[k] = heap[child];
      k = child;
    }
    heap[k] = last;
    return top;
  };
  const pit = new Int32Array(n);
  let pitHead = 0;
  let pitTail = 0;

  // Seeds: land cells on their label's boundary.
  for (let i = 0; i < n; i++) {
    if (!land(i)) continue;
    const L = route[i];
    const x = i % w;
    const y = (i - x) / w;
    let edge = x === 0 || y === 0 || x === w - 1 || y === h - 1;
    for (let k = 0; k < 8 && !edge; k++) {
      const j = i + DX[k] + DY[k] * w;
      if (route[j] !== L || elev[j] !== elev[j]) edge = true;
    }
    if (edge) {
      filled[i] = elev[i];
      push(i);
    }
  }

  for (;;) {
    let c;
    if (pitHead < pitTail && !(size && filled[heap[0]] <= filled[pit[pitHead]])) c = pit[pitHead++];
    else if (size) c = pop();
    else break;
    const L = route[c];
    const lift = filled[c] + FLAT_EPSILON_M;
    const x = c % w;
    const y = (c - x) / w;
    for (let k = 0; k < 8; k++) {
      const xx = x + DX[k];
      const yy = y + DY[k];
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const j = yy * w + xx;
      if (route[j] !== L || filled[j] === filled[j]) continue; // other label, or done
      const e = elev[j];
      if (e !== e) continue;
      if (e <= lift) {
        filled[j] = lift;
        pit[pitTail++] = j;
      } else {
        filled[j] = e;
        push(j);
      }
    }
  }
  return filled;
}

// Cell TWI over the grid: Float32Array(w*h), NaN where a cell isn't routed.
// `elev` Float32Array(w*h) metres (NaN = no data), `cellM` Float32Array(h)
// metres per cell on each row, `route` Int32Array(w*h) route labels.
export function cellTwi(elev, w, h, cellM, route) {
  const n = w * h;
  const filled = fillWithin(elev, route, w, h);
  const twi = new Float32Array(n).fill(NaN);
  const NB = Int32Array.of(1, w + 1, w, w - 1, -1, -w - 1, -w, -w + 1);

  // Donor counts: same-label routed neighbours strictly higher on the
  // filled surface (so it's a DAG).
  const donors = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const fi = filled[i];
    if (fi !== fi) continue;
    const L = route[i];
    const x = i % w;
    const y = (i - x) / w;
    const interior = x > 0 && y > 0 && x < w - 1 && y < h - 1;
    for (let k = 0; k < 8; k++) {
      if (!interior) {
        const xx = x + DX[k];
        const yy = y + DY[k];
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      }
      const j = i + NB[k];
      if (route[j] === L && filled[j] < fi) donors[j]++;
    }
  }

  // Upslope area (m²), own cell included, accumulated in topological order.
  const area = new Float64Array(n);
  const queue = new Int32Array(n);
  let qTail = 0;
  for (let i = 0; i < n; i++) {
    if (filled[i] !== filled[i]) continue;
    const m = cellM[(i / w) | 0];
    area[i] = m * m;
    if (!donors[i]) queue[qTail++] = i;
  }
  const wts = new Float64Array(8);
  // The surface the slope is read from, around cell i (label L, level fi).
  const sAt = (x, y, L, fi) => {
    if (x < 0) x = 0;
    else if (x >= w) x = w - 1;
    if (y < 0) y = 0;
    else if (y >= h) y = h - 1;
    const j = y * w + x;
    if (route[j] === L) {
      const f = filled[j];
      if (f === f) return f;
    }
    const e = elev[j];
    return e === e ? e : fi;
  };
  for (let qHead = 0; qHead < qTail; qHead++) {
    const i = queue[qHead];
    const L = route[i];
    const fi = filled[i];
    const x = i % w;
    const y = (i - x) / w;
    const m = cellM[y];

    const a = sAt(x - 1, y - 1, L, fi), b = sAt(x, y - 1, L, fi), c = sAt(x + 1, y - 1, L, fi);
    const d = sAt(x - 1, y, L, fi), f = sAt(x + 1, y, L, fi);
    const g = sAt(x - 1, y + 1, L, fi), hh = sAt(x, y + 1, L, fi), ii = sAt(x + 1, y + 1, L, fi);
    const gx = (c + 2 * f + ii - (a + 2 * d + g)) / (8 * m);
    const gy = (g + 2 * hh + ii - (a + 2 * b + c)) / (8 * m);
    const tan = Math.max(Math.sqrt(gx * gx + gy * gy), MIN_TAN);
    twi[i] = Math.log(area[i] / m / tan);

    let total = 0;
    const interior = x > 0 && y > 0 && x < w - 1 && y < h - 1;
    for (let k = 0; k < 8; k++) {
      wts[k] = 0;
      if (!interior) {
        const xx = x + DX[k];
        const yy = y + DY[k];
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      }
      const j = i + NB[k];
      if (route[j] !== L) continue;
      const drop = fi - filled[j];
      if (!(drop > 0)) continue; // higher, level, or not routed (NaN)
      const wk = Math.exp(MFD_EXPONENT * Math.log(drop / (DIST[k] * m))) * CONTOUR[k];
      wts[k] = wk;
      total += wk;
    }
    if (!(total > 0)) continue; // the label's outlet
    const ai = area[i] / total;
    for (let k = 0; k < 8; k++) {
      if (!wts[k]) continue;
      const j = i + NB[k];
      area[j] += ai * wts[k];
      if (--donors[j] === 0) queue[qTail++] = j;
    }
  }
  return twi;
}

// The finite values grouped by label (1..K) and sorted within each group:
// { start: Int32Array(K+1), sorted: Float32Array }; label k's values are
// sorted[start[k-1] .. start[k]).
export function segmentSort(values, label, nLabels) {
  const counts = new Int32Array(nLabels + 1);
  for (let i = 0; i < values.length; i++) {
    const L = label[i];
    if (L > 0 && values[i] === values[i]) counts[L]++;
  }
  const start = new Int32Array(nLabels + 1);
  for (let k = 1; k <= nLabels; k++) start[k] = start[k - 1] + counts[k];
  const sorted = new Float32Array(start[nLabels]);
  const fill = start.slice(0, nLabels);
  for (let i = 0; i < values.length; i++) {
    const L = label[i];
    if (L > 0 && values[i] === values[i]) sorted[fill[L - 1]++] = values[i];
  }
  for (let k = 0; k < nLabels; k++) if (start[k + 1] - start[k] > 1) sorted.subarray(start[k], start[k + 1]).sort();
  return { start, sorted };
}

// The q-quantile of a sorted run, interpolated.
export function quantileOf(s, a, b, q) {
  const n = b - a;
  if (!n) return NaN;
  const t = q * (n - 1);
  const k = Math.floor(t);
  return k + 1 < n ? s[a + k] + (s[a + k + 1] - s[a + k]) * (t - k) : s[a + k];
}

// Statistics per catchment: { cells: Uint32Array(K), mean, std, p10, p50,
// p90: Float32Array(K) } (NaN where a catchment has no cells).
export function catchmentStats(twi, label, nCatch) {
  const { start, sorted } = segmentSort(twi, label, nCatch);
  const cells = new Uint32Array(nCatch);
  const mean = new Float32Array(nCatch).fill(NaN);
  const std = new Float32Array(nCatch).fill(NaN);
  const p10 = new Float32Array(nCatch).fill(NaN);
  const p50 = new Float32Array(nCatch).fill(NaN);
  const p90 = new Float32Array(nCatch).fill(NaN);
  for (let c = 0; c < nCatch; c++) {
    const a = start[c];
    const b = start[c + 1];
    const nC = b - a;
    cells[c] = nC;
    if (!nC) continue;
    let sum = 0;
    for (let k = a; k < b; k++) sum += sorted[k];
    const mu = sum / nC;
    let ss = 0;
    for (let k = a; k < b; k++) ss += (sorted[k] - mu) ** 2;
    mean[c] = mu;
    std[c] = Math.sqrt(ss / nC);
    p10[c] = quantileOf(sorted, a, b, 0.1);
    p50[c] = quantileOf(sorted, a, b, 0.5);
    p90[c] = quantileOf(sorted, a, b, 0.9);
  }
  return { cells, mean, std, p10, p50, p90 };
}

// Each cell's place within its catchment: { pct: Float32Array(w*h), the
// cell's mid-rank among its catchment's cells in [0, 1] (NaN off them), so
// N quantile bins are floor(pct · N); lo, hi: Float32Array(K), each
// catchment's 1st and 99th percentile, for equal-interval bins }.
export function withinCatchment(twi, label, nCatch) {
  const { start, sorted } = segmentSort(twi, label, nCatch);
  const pct = new Float32Array(twi.length).fill(NaN);
  for (let i = 0; i < twi.length; i++) {
    const v = twi[i];
    const L = label[i];
    if (!(L > 0) || v !== v) continue;
    const a = start[L - 1];
    const b = start[L];
    const n = b - a;
    if (n === 1) {
      pct[i] = 0.5;
      continue;
    }
    // Lower and upper bounds of v in sorted[a, b).
    let lo = a, hi = b;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    let up = lo, top = b;
    while (up < top) {
      const mid = (up + top) >> 1;
      if (sorted[mid] <= v) up = mid + 1;
      else top = mid;
    }
    pct[i] = ((lo - a + up - a) / 2) / n;
  }
  const lo = new Float32Array(nCatch).fill(NaN);
  const hi = new Float32Array(nCatch).fill(NaN);
  for (let c = 0; c < nCatch; c++) {
    lo[c] = quantileOf(sorted, start[c], start[c + 1], 0.01);
    hi[c] = quantileOf(sorted, start[c], start[c + 1], 0.99);
  }
  return { pct, lo, hi };
}
