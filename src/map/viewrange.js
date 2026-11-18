// ====================================================================
// Colour range over the reaches in view
// ====================================================================
// With state.colorRange "view", the run's colour scale (and line width) is
// fitted to the reaches on screen, over every timestep, so it stays put
// during playback and only changes when the camera settles. The color/*
// functions are handed a stand-in dataset whose bounds and samples cover
// just those reaches; everything else is the run's.
import { state, map } from "../state.js";
import { isValid, reachSetOf } from "../config.js";

// Cells read per refit at most; past this, timesteps are strided.
const MAX_CELLS = 5e6;

let view = null; // { data, rows }: rows of that run's reaches last seen on screen
let cache = null; // { view, variable, dataset }

// Bounds and a value array over `rows` of `variable`, every timestep (or a
// stride of them). A diff's range stays symmetric about zero.
export function viewDataset(dataset, variable, rows) {
  const m = dataset.matrices[variable];
  const n = dataset.nTimes;
  const step = Math.max(1, Math.ceil((rows.length * n) / MAX_CELLS));
  const values = [];
  let min = Infinity;
  let max = -Infinity;
  for (const row of rows) {
    const base = row * n;
    for (let t = 0; t < n; t += step) {
      const v = m[base + t];
      if (!isValid(v)) continue;
      values.push(v);
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (!values.length) return dataset;
  if (dataset.isDiff) {
    max = Math.max(-min, max);
    min = -max;
  }
  // The spread leaves the run's derived cache behind (it's non-enumerable),
  // so samples and breaks are computed afresh from `values`.
  return {
    ...dataset,
    matrices: { [variable]: Float32Array.from(values) },
    bounds: { ...dataset.bounds, [variable]: { min, max } },
  };
}

// The dataset the colour scale and legend are built from.
export function colorDataset() {
  const data = state.data;
  if (!data || state.colorRange !== "view" || view?.data !== data || !view.rows.length) return data;
  if (cache?.view !== view || cache.variable !== state.variable)
    cache = { view, variable: state.variable, dataset: viewDataset(data, state.variable, view.rows) };
  return cache.dataset;
}

// Re-read which of the run's reaches are on screen. Returns true when the
// colour range may have changed, so the caller repaints.
export function measureView() {
  const data = state.data;
  if (!data || state.colorRange !== "view") return false;
  const { layer } = reachSetOf(data);
  if (!map.getLayer(layer)) return false;
  const rows = new Set();
  for (const f of map.queryRenderedFeatures({ layers: [layer] })) {
    const row = data.index.get(f.id);
    if (row !== undefined) rows.add(row);
  }
  const next = Int32Array.from(rows).sort();
  if (view?.data === data && sameRows(view.rows, next)) return false;
  view = { data, rows: next };
  return true;
}

export function clearView() {
  view = null;
  cache = null;
}

function sameRows(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
