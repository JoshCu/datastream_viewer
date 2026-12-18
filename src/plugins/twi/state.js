// The TWI plugin's settings and results. Imports nothing.
//
// `display` picks what's drawn: "catchment" (one value per catchment, from
// `entries`), "zones" (each cell binned within its own catchment) or "cell"
// (each cell's value), the last two from the view `field`.
//
// `entries` holds the catchments computed at the current resolution:
// Map<feature id, { cells, mean, std, p10, p50, p90, bbox, edited, z }>,
// `bbox` in Mercator [0, 1] units, `edited` when terrain edits were under
// it (never saved). `gen` moves on with every change to what's painted.
export const twiState = {
  active: false, // the layer entry is shown
  display: "catchment", // "catchment" | "zones" | "cell"
  detail: -1, // the field's zoom relative to the map's: -2 coarse, -1 normal, 0 fine
  outline: true, // catchment edges over the zones
  res: 11, // DEM zoom of 512 px tiles (constants.js TWI_RESOLUTIONS)
  stat: "mean", // "mean" | "p50" per catchment
  method: "quantile", // "quantile" | "equal" | "fixed"
  bins: 7,
  min: 4, // the fixed range
  max: 16,
  colormap: "ylgnbu",
  reverse: true, // the colour map runs high → low, so the wet end is the dark one
  opacity: 0.75,
  entries: new Map(),
  gen: 0,
  breaks: [], // N - 1 ascending thresholds, per catchment display
  // The view field: { z, x0, y0, w, h, tileSize, twi, label, pct, lo, hi,
  // ids, sample (sorted finite values, subsampled), complete }, or null.
  field: null,
  fieldBreaks: [], // the field's thresholds (cell display, fixed zones)
};
