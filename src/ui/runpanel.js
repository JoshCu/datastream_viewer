// ====================================================================
// The Run panel: what's loaded (features, steps, reference time) and how
// it's coloured, through the variable control (ui/variablecontrol.js) with
// the `run` setting (variable, scale, colour map and range, in a link and
// saved). The control says what changed; this sets state and repaints.
// Shown while a run is loaded.
// ====================================================================
import { state } from "../state.js";
import { VARIABLE_KEYS } from "../config.js";
import { hasVariable, variableInfo } from "../data/access.js";
import { applyResultsPaint, scheduleFeatureStateUpdate } from "../map/paint.js";
import { colorDataset, measureView } from "../map/viewrange.js";
import { setRunColormapId } from "./colormap.js";
import { addLegend } from "./legends.js";
import { onTimeChange } from "./time.js";
import { redrawTimeline } from "./timelinedock.js";
import { variableControl } from "./variablecontrol.js";

const $ = (id) => document.getElementById(id);
let vc = null;

export function setupRunPanel() {
  vc = variableControl({
    mount: $("runVariableControl"),
    idPrefix: "run",
    setting: "run",
    settingLabel: "Run display",
    dataset: () => state.data,
    colorDataset: () => colorDataset(),
    variables: () =>
      VARIABLE_KEYS.map((key) => ({ key, ...variableInfo(key), disabled: !hasVariable(key) })),
    show: { variable: true, scale: true, range: true, colormap: true, units: true, legend: true, stats: true },
    value: {
      variable: state.variable,
      scale: state.scale,
      colormap: state.colormap,
      diffColormap: state.diffColormap,
      range: state.colorRange,
    },
    onChange(v, what) {
      if (what === "variable") {
        state.variable = v.variable;
        applyResultsPaint();
        // scheduleFeatureStateUpdate() ends in refreshTooltip().
        scheduleFeatureStateUpdate();
        redrawTimeline(); // the run's clip draws this variable's total
      } else if (what === "scale") {
        // Only the expression reads the scale: no feature-state re-apply.
        state.scale = v.scale;
        applyResultsPaint();
      } else if (what === "range") {
        state.colorRange = v.range;
        measureView();
        applyResultsPaint();
      } else if (what === "colormap") {
        setRunColormapId(v.colormap);
        applyResultsPaint();
      }
    },
  });
  // A link's or a saved `run=` takes over the defaults before anything paints.
  const v = vc.value;
  state.variable = v.variable;
  state.scale = v.scale;
  state.colorRange = v.range;
  state.colormap = v.colormap;

  // The run's legend in the map's key (ui/legends.js) is the panel's own.
  addLegend({
    id: "run",
    get title() {
      return vc.legend()?.title ?? "";
    },
    get min() {
      return vc.legend()?.min ?? "";
    },
    get max() {
      return vc.legend()?.max ?? "";
    },
    get colors() {
      return vc.legend()?.colors ?? [];
    },
    visible: () => !!state.data,
  });
  onTimeChange((i) => vc.setTime(i));
}

// Reaction to the active run changing (registered in map/init.js before
// the paint): a variable the run lacks gives way to one it has, so the
// new run is painted with it.
export function syncRunPanel({ data }) {
  $("runPanel").style.display = data ? "block" : "none";
  if (!data) return;
  state.variable = vc.refresh().variable;
  vc.setTime(state.timeIndex);
  const refTime = data.refTime;
  $("featureCount").textContent = data.featureIds.length;
  $("timeSteps").textContent = data.nTimes;
  $("refTime").textContent = typeof refTime === "string" ? refTime.substring(0, 10) : "N/A";
}

// The colour range or the run's bounds changed (the view refit).
export function refreshRunPanel() {
  if (state.data) vc?.refresh();
}
