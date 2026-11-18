// ====================================================================
// Click info panel for a reach: its value and hydrofabric attributes. The
// time series opens in the hydrograph dock, with the reach's USGS gage
// observations when one sits on it.
// ====================================================================
import { state } from "../state.js";
import { REACH_SETS, isValid, reachSetOf } from "../config.js";
import { valueAt, variableInfo } from "../data/access.js";
import { gageSiteForReach } from "../map/gages.js";
import { labeledRow, labeledRows } from "./dom.js";
import { openHydrograph } from "./hydrograph.js";
import { displayUnits, onFlowUnitsChange, toDisplay } from "../units.js";

// The value row last shown, re-rendered when the flow units change (the gage
// panel shares #info-content, so it may no longer be on the page).
let shown = null;

function valueRow({ variable, value }) {
  const { label, units } = variableInfo(variable);
  const text =
    value !== undefined && isValid(value)
      ? `${toDisplay(value, units).toFixed(4)} ${displayUnits(units)}`
      : "--";
  return labeledRow(label, text);
}

onFlowUnitsChange(() => {
  if (!shown?.el.isConnected) return;
  const el = valueRow(shown);
  shown.el.replaceWith(el);
  shown.el = el;
});

export function showFeatureInfo(feature) {
  const id = feature.id;
  const row = state.data.index.get(id);
  document.getElementById("info-id").textContent = reachSetOf(state.data).label(id, state.data);

  const variable = state.variable;
  const value = row === undefined ? undefined : valueAt(variable, row, state.timeIndex);
  shown = { variable, value, el: null };
  shown.el = valueRow(shown);

  const rows = [];
  // Straight from the vector tile, so these are built as text nodes.
  for (const [key, val] of Object.entries(feature.properties || {})) {
    if (key === "id") continue;
    rows.push([key, val]);
  }

  document.getElementById("info-content").replaceChildren(shown.el, labeledRows(rows));
  document.getElementById("info-panel").classList.add("visible");

  // An NWM reach names its USGS gage in the tile (`gages`, omitted when it
  // has none); hydrofabric gages come from the gage layer.
  const set = reachSetOf(state.data);
  const site =
    set === REACH_SETS.nwm
      ? feature.properties?.gages || null
      : set === REACH_SETS.grid
        ? null // grid cells have no gages
        : gageSiteForReach(id);
  openHydrograph({ reachId: id, site });
}
