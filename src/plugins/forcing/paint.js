// ====================================================================
// Catchment painting for the loaded forcing run.
//
// Same split as the flowpath results (map/paint.js): the fill-color
// expression is set once per (variable, scale, bounds) and reads
// ["feature-state", "value"]; changing the forcing timestep only rewrites
// feature-state, for just the catchments on screen (map/statepainter.js).
// Feature-state is per source, so it can't collide with the flowpaths'.
// ====================================================================
import { map } from "../../state.js";
import { forcingState } from "./state.js";
import { DIVIDE_FEATURE, FORCING_FILL_OPACITY, FORCING_LAYER, NO_DATA_COLOR } from "../../config.js";
import { resultColorExpression } from "../../color/expressions.js";
import { colormapColors } from "../../color/colormaps.js";
import { createStatePainter } from "../../map/statepainter.js";
import { emitForcingChange } from "./store.js";

const painter = createStatePainter({
  layer: FORCING_LAYER,
  feature: DIVIDE_FEATURE,
  lookup: () => {
    const run = forcingState.run;
    const variable = forcingState.variable;
    if (!run || !variable) return null;
    const t = forcingState.timeIndex;
    const n = run.nTimes;
    const m = run.matrices[variable];
    return {
      index: run.index,
      key: variable + ":" + t,
      value: (row) => m[row * n + t],
    };
  },
});

export const scheduleForcingPaint = painter.schedule;
export const forcingTileLoaded = painter.tileLoaded;

// The camera moved: requery the on-screen catchments once it settles.
export function invalidateForcingView() {
  painter.markViewDirty();
  painter.schedule();
}

// (Re)apply the colour expression — after a variable/scale change, and after
// every load batch, since bounds grow as rows arrive — and repaint.
export function applyForcingPaint() {
  const { run, variable, scale, colormap } = forcingState;
  if (!map.getLayer(FORCING_LAYER)) return;
  if (!run || !variable) {
    map.setPaintProperty(FORCING_LAYER, "fill-color", NO_DATA_COLOR);
    return;
  }
  map.setPaintProperty(
    FORCING_LAYER,
    "fill-color",
    resultColorExpression(run, variable, scale, colormapColors(colormap)),
  );
  painter.invalidate();
  painter.markViewDirty();
  painter.schedule();
}

// Drop `run`'s colours. Feature-state is cleared too: a later run that
// lacks some catchment must not inherit this one's value for it. Only our
// key (`value`), since rain and the wetness index paint the same features;
// removing one key needs the id, so this goes through the run's catchments.
export function clearForcingPaint(run) {
  painter.reset();
  if (!map.getLayer(FORCING_LAYER)) return;
  if (run?.index && map.getSource(DIVIDE_FEATURE.source)) {
    const target = { ...DIVIDE_FEATURE, id: 0 };
    for (const id of run.index.keys()) {
      target.id = id;
      map.removeFeatureState(target, "value");
    }
  }
  map.setPaintProperty(FORCING_LAYER, "fill-color", NO_DATA_COLOR);
}

// Show or hide the colours. By opacity rather than the layer's visibility: the
// layer stays rendered so catchment clicks and viewport queries keep hitting it,
// and painting carries on underneath.
export function setForcingVisible(on) {
  forcingState.visible = on;
  if (map.getLayer(FORCING_LAYER)) {
    map.setPaintProperty(FORCING_LAYER, "fill-opacity", on ? FORCING_FILL_OPACITY : 0);
  }
}

// The only way to change the forcing timestep (the forcing counterpart of
// ui/time.js's setTimeIndex): repaint, then tell the panel and plot.
export function setForcingTimeIndex(i) {
  const run = forcingState.run;
  if (!run) return;
  const clamped = Math.max(0, Math.min(run.nTimes - 1, i));
  if (clamped === forcingState.timeIndex) return;
  forcingState.timeIndex = clamped;
  painter.schedule();
  emitForcingChange("time");
}
