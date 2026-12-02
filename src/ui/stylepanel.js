// ====================================================================
// Map Styles panel: colour / width / opacity of the map's own layers
// (map/mapstyles.js, saved) and of each loaded GeoPackage table
// (map/gpkg.js, this session). One collapsible group per target.
// ====================================================================
import { STYLE_TARGETS, isStyleDefault, resetStyle, setStyleValue, setupMapStyles, styleValues } from "../map/mapstyles.js";
import { listGpkgs, onGpkgChange, setGpkgLayerStyle } from "../map/gpkg.js";

const $ = (id) => document.getElementById(id);

// A GeoPackage table's controls, keyed like a STYLE_TARGETS entry's props.
const GPKG_PROPS = {
  color: { type: "color", label: "Colour" },
  opacity: { type: "range", label: "Fill opacity", min: 0, max: 1, step: 0.05 },
  width: { type: "range", label: "Line width", min: 0, max: 8, step: 0.25 },
  radius: { type: "range", label: "Point radius", min: 1, max: 16, step: 0.5 },
};

function control(spec, value, onInput) {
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

function targetGroup(t) {
  const { details, reset } = group(t.label, {
    hint: t.hint,
    onReset: () => {
      resetStyle(t.key);
      const v = styleValues(t.key);
      for (const [k, c] of Object.entries(controls)) c.set(v[k]);
      sync();
    },
  });
  const sync = () => {
    reset.disabled = isStyleDefault(t.key);
  };
  const v = styleValues(t.key);
  const controls = {};
  for (const [k, spec] of Object.entries(t.props)) {
    controls[k] = control(spec, v[k], (val) => {
      setStyleValue(t.key, k, val);
      sync();
    });
    details.append(controls[k].row);
  }
  sync();
  return details;
}

function gpkgGroups() {
  return listGpkgs().flatMap((pkg) =>
    pkg.layers.map((layer) => {
      const { details } = group(`${pkg.name} · ${layer.name}`);
      for (const [k, spec] of Object.entries(GPKG_PROPS)) {
        details.append(control(spec, layer.style[k], (val) => setGpkgLayerStyle(pkg.id, layer.key, { [k]: val })).row);
      }
      return details;
    }),
  );
}

export function setupStylePanel() {
  setupMapStyles();
  $("styleTargets").replaceChildren(...STYLE_TARGETS.map(targetGroup));

  // Rebuild the GeoPackage groups only when the set of tables changes, not on
  // every style tweak (which would drop the slider mid-drag).
  let signature = "";
  const renderGpkg = () => {
    const sig = listGpkgs().map((p) => `${p.id}:${p.layers.length}`).join(",");
    if (sig === signature) return;
    signature = sig;
    const groups = gpkgGroups();
    $("styleGpkgSection").style.display = groups.length ? "" : "none";
    $("styleGpkg").replaceChildren(...groups);
  };
  onGpkgChange(renderGpkg);
  renderGpkg();
}
