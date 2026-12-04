// ====================================================================
// Forcings as a hydrograph provider: the target's catchment row from the
// forcing files set in the Forcings panel (cat-N drains to wb-N, so a reach
// and its catchment are one target). The section picks which variables to
// show, several at once, and the choice sticks across targets. Precipitation
// goes on the "rain" plot next to the rain products; every other variable
// gets its own plot above main, in display units (forcingMeta). A catchment
// not in the loaded run is fetched on its own (one row per variable).
// ====================================================================
import { forcingState, map } from "../state.js";
import { HIDDEN_FILTER, TIMELINE_COLORS, forcingMeta } from "../config.js";
import { seriesAt } from "../data/access.js";
import { ensureCatchment, hasForcingSource } from "./loader.js";
import { onForcingChange } from "./store.js";
import {
  addHydrographProvider,
  defineHydrographPlot,
  hydrographTarget,
  onHydrographTarget,
  refreshHydrograph,
} from "../ui/hydrograph.js";
import { hydroNote, hydroRow } from "../ui/hydrosection.js";

// The catchment outline while it's charted (basemap-style.js).
const SELECTED_LAYER = "forcing-selected";

const shown = new Set(); // forcing variable names to chart
const fetching = new Map(); // catId -> the ensureCatchment promise
let missing = null; // a catId no forcing file has

// What a catchment click shows when nothing is picked yet: precipitation and
// temperature (the forcing plot's two at a glance), else the first two.
function defaultVariables(vars) {
  const pick = vars.filter((v) => forcingMeta(v).bars || /^TMP|temp/i.test(v));
  return (pick.length ? pick : vars).slice(0, 2);
}

// The variables' plot: precipitation shares "rain"; others one each.
function plotFor(v) {
  const meta = forcingMeta(v);
  // The rain plugin defines the same plot; whichever comes first makes it.
  if (meta.bars && meta.units === "mm/h")
    return defineHydrographPlot({ id: "rain", label: "Rain", units: "mm/h", kind: "bar", height: 0.24 }).id;
  return defineHydrographPlot({ id: `forcing.${v}`, label: meta.label, units: meta.units || "–", height: 0.24 }).id;
}

function build(el, target, api) {
  const vars = forcingState.run?.variables ?? [];
  const note = hydroNote(forcingState.run ? (forcingState.run.label ?? forcingState.sourceLabel ?? "") : "Loads with the first catchment");
  if (!vars.length) {
    // No rows loaded yet, so the variable list is unknown: load this one.
    const show = document.createElement("button");
    show.className = "hydro-chip";
    show.textContent = "Show";
    show.addEventListener("click", () => {
      shown.add("*");
      api.update();
    });
    el.append(hydroRow(show, note));
    return;
  }
  const boxes = document.createElement("div");
  boxes.className = "hydro-forcing-vars";
  for (const v of vars) {
    const label = document.createElement("label");
    label.className = "hydro-toggle";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = shown.has(v);
    box.addEventListener("change", () => {
      if (box.checked) shown.add(v);
      else shown.delete(v);
      api.update();
    });
    const meta = forcingMeta(v);
    label.title = v;
    label.append(box, ` ${meta.label}${meta.units ? ` (${meta.units})` : ""}`);
    boxes.append(label);
  }
  if (missing === target.catId) note.textContent = `cat-${target.catId} isn't in the forcing files`;
  el.append(boxes, hydroRow(note));
}

// "*" (picked before any variable was known) stands for the defaults.
function resolveShown(run) {
  if (!shown.has("*")) return;
  shown.delete("*");
  for (const v of defaultVariables(run.variables)) shown.add(v);
}

function seriesOf(run, catId) {
  resolveShown(run);
  const out = [];
  for (const v of run.variables) {
    if (!shown.has(v)) continue;
    const s = seriesAt(run, catId, v);
    if (!s) continue;
    const meta = forcingMeta(v);
    out.push({
      plot: plotFor(v),
      key: `forcing:${v}`,
      label: `Forcing ${meta.label.toLowerCase()}`,
      units: meta.units || "–",
      kind: meta.bars ? "bar" : "line",
      color: TIMELINE_COLORS.forcing,
      times: s.times,
      values: s.values.map((x) => x * meta.scale + meta.offset),
    });
  }
  return out;
}

// The row if it's in, else fetch it (once per catchment) and then chart it.
function series(target, { status }) {
  if (!shown.size && target.from === "catchment") shown.add("*");
  if (!shown.size) return [];
  const { catId } = target;
  const run = forcingState.run;
  if (run?.index.has(catId)) return seriesOf(run, catId);
  if (missing === catId) return [];
  if (!fetching.has(catId)) {
    fetching.set(
      catId,
      ensureCatchment(catId, null).finally(() => fetching.delete(catId)),
    );
  }
  status("Loading forcings…");
  return fetching.get(catId).then(
    (found) => {
      status("");
      if (!found) missing = catId;
      // The run may have just been made: its variables are the section's.
      refreshHydrograph({ sections: true });
      return [];
    },
    (err) => {
      status(`Forcings: ${err.message}`);
      return [];
    },
  );
}

export function setupForcingHydro() {
  addHydrographProvider({
    id: "forcing",
    order: 20,
    applies: (t) => t.catId != null && hasForcingSource(),
    section: { title: "Forcings here", build },
    series,
  });
  onForcingChange(({ kind }) => {
    if (kind === "time" || !hydrographTarget()) return;
    if (kind === "sources") missing = null;
    // New files or rows: the variable list and what's charted may change.
    refreshHydrograph({ sections: kind !== "rows" });
  });
  // The charted catchment is outlined on the map.
  onHydrographTarget((t) => {
    if (!map?.getLayer(SELECTED_LAYER)) return;
    const on = t?.catId != null && hasForcingSource();
    map.setFilter(SELECTED_LAYER, on ? ["==", ["id"], t.catId] : HIDDEN_FILTER);
  });
}
