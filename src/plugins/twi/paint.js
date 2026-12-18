// ====================================================================
// The per-catchment display: a fill on the core `divides` source coloured
// by feature-state (key `twi`, so forcings' `value` and rain's `rain` can
// be on the same features), written by a state painter for the catchments
// on screen (map/statepainter.js). The colour is a `step` over the bins'
// breaks, so changing the bins or colours only rewrites the paint
// expression; new results only write feature-state.
//
// Breaks come from every catchment computed at the current resolution, not
// just those in view (bins.js: quantiles, equal steps over the 1st–99th
// percentile, or a fixed range). Quantile and equal-interval breaks adapt
// as catchments are added, so colours can shift while computing; a fixed
// range holds them.
// ====================================================================
import { map } from "../../state.js";
import { DIVIDE_FEATURE } from "../../config.js";
import { createStatePainter } from "../../map/statepainter.js";
import { twiState } from "./state.js";
import { TWI_LAYER, TWI_STATE_KEY } from "./constants.js";
import { binColors, breaksFrom, binOf } from "./bins.js";

// No value yet: a feature-state that's missing reads as this.
const NONE = -1e9;

const spec = {
  id: TWI_LAYER,
  type: "fill",
  source: DIVIDE_FEATURE.source,
  "source-layer": DIVIDE_FEATURE.sourceLayer,
  layout: { visibility: "none" },
  paint: { "fill-color": "#000000", "fill-opacity": 0, "fill-antialias": false },
};

const painter = createStatePainter({
  layer: TWI_LAYER,
  feature: DIVIDE_FEATURE,
  stateKey: TWI_STATE_KEY,
  lookup: () => {
    if (!twiState.active || twiState.display !== "catchment") return null;
    const stat = twiState.stat;
    return {
      index: twiState.entries,
      key: `${twiState.gen}:${stat}`,
      value: (e) => (Number.isFinite(e[stat]) ? e[stat] : NONE),
    };
  },
});

function setProp(kind, prop, value) {
  spec[kind][prop] = value;
  if (map.getLayer(TWI_LAYER)) {
    if (kind === "paint") map.setPaintProperty(TWI_LAYER, prop, value);
    else map.setLayoutProperty(TWI_LAYER, prop, value);
  }
}

// ---- Bins ------------------------------------------------------------------

// The current stat over every computed catchment, sorted.
export function sortedValues() {
  const stat = twiState.stat;
  const vals = [];
  for (const e of twiState.entries.values()) if (Number.isFinite(e[stat])) vals.push(e[stat]);
  return Float64Array.from(vals).sort();
}

// How many computed catchments fall in each bin.
export function binCounts(breaks = twiState.breaks) {
  const counts = new Array(breaks.length + 1).fill(0);
  const stat = twiState.stat;
  for (const e of twiState.entries.values()) {
    const v = e[stat];
    if (Number.isFinite(v)) counts[binOf(v, breaks)]++;
  }
  return counts;
}

// ---- Paint -----------------------------------------------------------------

function colorExpression(breaks, colors) {
  const v = ["coalesce", ["feature-state", TWI_STATE_KEY], NONE];
  if (!breaks.length) return colors[Math.floor(colors.length / 2)];
  return ["step", v, colors[0], ...breaks.flatMap((b, i) => [b, colors[i + 1]])];
}

function opacityExpression() {
  const v = ["coalesce", ["feature-state", TWI_STATE_KEY], NONE];
  return ["case", ["<=", v, NONE / 2], 0, twiState.opacity];
}

// Rebin and repaint the expression (bins, method, colours, stat, or new
// values that move the breaks).
export function applyTwiPaint() {
  twiState.breaks = breaksFrom(sortedValues(), twiState);
  const colors = binColors(twiState.bins, twiState.colormap, twiState.reverse);
  setProp("paint", "fill-color", colorExpression(twiState.breaks, colors));
  setProp("paint", "fill-opacity", opacityExpression());
}

export function setTwiOpacity() {
  setProp("paint", "fill-opacity", opacityExpression());
}

export function setTwiLayerVisible(on) {
  setProp("layout", "visibility", on ? "visible" : "none");
  if (on) repaintAll();
}

// Every on-screen catchment again (the view or the values changed).
export function repaintAll() {
  painter.invalidate();
  painter.markViewDirty();
  painter.schedule();
}

export const twiTileLoaded = (tileID) =>
  twiState.active && twiState.display === "catchment" && painter.tileLoaded(tileID);

// Entries went away: their feature-state goes too (only our key).
export function removeTwiState(ids) {
  if (!map.getSource(DIVIDE_FEATURE.source)) return;
  const target = { ...DIVIDE_FEATURE, id: 0 };
  for (const id of ids) {
    target.id = id;
    map.removeFeatureState(target, TWI_STATE_KEY);
  }
}

// The style was replaced: the source is new, so its feature-state is gone
// and the painter's bookkeeping is stale.
export function twiStyleLoaded() {
  painter.reset();
  if (twiState.active && twiState.display === "catchment") repaintAll();
}

export function setupTwiPaint(ctx) {
  ctx.layers.add(spec, "under-rivers");
  applyTwiPaint();
}

export function teardownTwiPaint() {
  painter.reset();
  removeTwiState(twiState.entries.keys());
}
