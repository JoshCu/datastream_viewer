// ====================================================================
// Map Styles panel: colour / width / opacity of the map's own layers
// (map/mapstyles.js, saved) and of each loaded GeoPackage table
// (map/gpkg.js, this session). One collapsible group per target. The style
// window (ui/stylewindow.js, a layers-menu gear) shows one target at a time
// with the same controls.
// ====================================================================
import {
  STYLE_TARGETS,
  isStyleDefault,
  onStyleTargetsChange,
  resetStyle,
  setStyleValue,
  setupMapStyles,
  styleValues,
} from "../map/mapstyles.js";
import { GPKG_STYLE_PROPS, listGpkgs, onGpkgChange, setGpkgLayerStyle } from "../map/gpkg.js";

const $ = (id) => document.getElementById(id);

// One control row: { row, set(value) }.
export function styleControl(spec, value, onInput) {
  const row = document.createElement("label");
  row.className = "style-row";
  const name = document.createElement("span");
  name.className = "style-label";
  name.textContent = spec.label;
  const input = document.createElement("input");
  input.type = spec.type;
  input.value = value;
  const out = document.createElement("span");
  out.className = "style-value";
  if (spec.type === "range") {
    Object.assign(input, { min: spec.min, max: spec.max, step: spec.step });
    input.value = value;
    out.textContent = value;
  }
  input.addEventListener("input", () => {
    const v = spec.type === "range" ? Number(input.value) : input.value;
    if (spec.type === "range") out.textContent = v;
    onInput(v);
  });
  row.append(name, input, out);
  return { row, set: (v) => {
    input.value = v;
    if (spec.type === "range") out.textContent = v;
  } };
}

function group(label, { hint, onReset } = {}) {
  const details = document.createElement("details");
  details.className = "style-group";
  const summary = document.createElement("summary");
  const title = document.createElement("span");
  title.textContent = label;
  summary.append(title);
  let reset = null;
  if (onReset) {
    reset = document.createElement("button");
    reset.className = "style-reset";
    reset.textContent = "Reset";
    reset.addEventListener("click", (e) => {
      e.preventDefault();
      onReset();
    });
    summary.append(reset);
  }
  details.append(summary);
  if (hint) {
    const p = document.createElement("p");
    p.className = "style-hint";
    p.textContent = hint;
    details.append(p);
  }
  return { details, reset };
}

// One target's controls. `onChange` tells a parent group to re-check its
// own Reset button. Returns { details, reset() }.
function targetGroup(t, onChange = () => {}) {
  const doReset = () => {
    resetStyle(t.key);
    const v = styleValues(t.key);
    for (const [k, c] of Object.entries(controls)) c.set(v[k]);
    sync();
  };
  const { details, reset } = group(t.label, { hint: t.hint, onReset: doReset });
  const sync = () => {
    reset.disabled = isStyleDefault(t.key);
    onChange();
  };
  const v = styleValues(t.key);
  const controls = {};
  for (const [k, spec] of Object.entries(t.props)) {
    controls[k] = styleControl(spec, v[k], (val) => {
      setStyleValue(t.key, k, val);
      sync();
    });
    details.append(controls[k].row);
  }
  sync();
  return { details, reset: doReset };
}

// Targets in order, with the ones sharing a `group` nested under one
// collapsible heading (at the first member's place) whose Reset resets them all.
function targetGroups(targets) {
  const out = [];
  const parents = new Map();
  for (const t of targets) {
    if (!t.group) {
      out.push(targetGroup(t).details);
      continue;
    }
    let parent = parents.get(t.group);
    if (!parent) {
      const members = [];
      const g = group(t.group, { onReset: () => members.forEach((m) => m.reset()) });
      g.details.classList.add("style-parent");
      parent = { ...g, members, keys: [] };
      parent.sync = () => {
        g.reset.disabled = parent.keys.every(isStyleDefault);
      };
      parents.set(t.group, parent);
      out.push(g.details);
    }
    parent.keys.push(t.key);
    const child = targetGroup(t, () => parent.sync());
    parent.members.push(child);
    parent.details.append(child.details);
  }
  for (const p of parents.values()) p.sync();
  return out;
}

function gpkgGroups() {
  return listGpkgs().flatMap((pkg) =>
    pkg.layers.map((layer) => {
      const { details } = group(`${pkg.name} · ${layer.name}`);
      for (const [k, spec] of Object.entries(GPKG_STYLE_PROPS)) {
        details.append(styleControl(spec, layer.style[k], (val) => setGpkgLayerStyle(pkg.id, layer.key, { [k]: val })).row);
      }
      return details;
    }),
  );
}

let renderGpkg = () => {};

// The style window changed values behind the panel's back: rebuild it,
// keeping which groups are open.
export function refreshStylePanel() {
  const open = new Set([...document.querySelectorAll("#stylePanel details[open] > summary > span")].map((s) => s.textContent));
  $("styleTargets").replaceChildren(...targetGroups(STYLE_TARGETS));
  renderGpkg(true);
  for (const d of document.querySelectorAll("#stylePanel details")) {
    if (open.has(d.querySelector(":scope > summary > span")?.textContent)) d.open = true;
  }
}

export function setupStylePanel() {
  setupMapStyles();
  $("styleTargets").replaceChildren(...targetGroups(STYLE_TARGETS));

  // Rebuild the GeoPackage groups only when the set of tables changes, not on
  // every style tweak (which would drop the slider mid-drag).
  let signature = "";
  renderGpkg = (force = false) => {
    const sig = listGpkgs().map((p) => `${p.id}:${p.layers.length}`).join(",");
    if (sig === signature && !force) return;
    signature = sig;
    const groups = gpkgGroups();
    $("styleGpkgSection").style.display = groups.length ? "" : "none";
    $("styleGpkg").replaceChildren(...groups);
  };
  onGpkgChange(renderGpkg);
  renderGpkg();
  // A plugin's targets come and go (ctx.style.target).
  onStyleTargetsChange(refreshStylePanel);
}
