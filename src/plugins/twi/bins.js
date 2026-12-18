// ====================================================================
// Bins and their colours, shared by the per-catchment fill (paint.js) and
// the view field's image (fieldpaint.js). Pure: reads only what it's given.
// ====================================================================
import { colormapColors } from "../../color/colormaps.js";

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// N colours evenly along a colour map's stops, as [r, g, b].
export function binRgb(n, id, reverse) {
  const stops = colormapColors(id).map(hexToRgb);
  if (reverse) stops.reverse();
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : (i / (n - 1)) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t));
    const f = t - k;
    out.push(stops[k].map((v, j) => Math.round(v + (stops[k + 1][j] - v) * f)));
  }
  return out;
}

export const binColors = (n, id, reverse) =>
  binRgb(n, id, reverse).map((c) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`);

// The q-quantile of a sorted array, interpolated.
export function quantile(s, q) {
  if (!s.length) return NaN;
  const t = q * (s.length - 1);
  const k = Math.floor(t);
  return k + 1 < s.length ? s[k] + (s[k + 1] - s[k]) * (t - k) : s[k];
}

// N - 1 strictly ascending thresholds over sorted values `s`:
// "quantile" (equal counts), "equal" (equal steps over the 1st–99th
// percentile) or "fixed" (equal steps over [min, max]). [] when there's
// nothing to bin. When the values are all one (or too few distinct for
// quantiles), equal steps over a unit range centred on them instead, so the
// value sits in a middle bin rather than an arbitrary one.
export function breaksFrom(s, { method, bins: n, min, max }) {
  let lo, hi;
  if (method === "fixed") {
    lo = Math.min(min, max);
    hi = Math.max(min, max);
  } else {
    if (!s.length) return [];
    if (method === "quantile") {
      const out = [];
      for (let k = 1; k < n; k++) out.push(quantile(s, k / n));
      if (out.every((b, i) => i === 0 || b > out[i - 1])) return out;
    }
    lo = quantile(s, 0.01);
    hi = quantile(s, 0.99);
  }
  if (!(hi > lo)) {
    lo -= 0.5;
    hi = lo + 1;
  }
  const out = [];
  for (let k = 1; k < n; k++) out.push(lo + ((hi - lo) * k) / n);
  return out;
}

// The bin of v among `breaks` (0 .. breaks.length).
export function binOf(v, breaks) {
  let lo = 0;
  let hi = breaks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (v >= breaks[mid]) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
