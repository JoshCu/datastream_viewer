// ====================================================================
// User style choices for the map's own layers: a registry of targets, each
// with its controls' defaults and an apply(values) that paints them. Saved as
// the `styles` setting (ui/settings.js) and re-applied after a style load.
//
// The core's targets are STYLE_TARGETS' first entries; plugins add theirs at
// runtime through ctx.style.target (plugins/host.js → registerStyleTarget),
// keyed "<plugin>.<key>". A `session: true` target isn't saved (a
// GeoPackage table, whose package only exists while it's loaded).
// (GeoPackage tables are session targets, registered by the gpkg plugin.)
//
// A target with a `group` is listed under that group's heading in the panel
// (the HUC levels), as the plugin spec lists targets by owner.
// ====================================================================
import { map } from "../state.js";
import { setting } from "../ui/settings.js";
import { HUC_LEVELS, hucLineLayer } from "../config.js";
import { BASE_FLOWPATH_PAINT, BASE_NWM_PAINT, mapWidthStops, setFlowpathCustom } from "./flowpathstyle.js";
import { ORDER_FADE_OPACITY } from "./basemap-style.js";

// Where the values were saved before the settings store.
const STORAGE_KEY = "mapStyles";

// "rgb(0, 119, 187)" -> "#0077bb", for <input type="color">.
function hex(css) {
  const m = css.match(/\d+/g);
  if (!css.startsWith("rgb") || !m) return css;
  return "#" + m.slice(0, 3).map((v) => Number(v).toString(16).padStart(2, "0")).join("");
}

function rgba(hexColor, a) {
  const n = parseInt(hexColor.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

const color = (def) => ({ type: "color", label: "Colour", def });
const range = (label, def, min, max, step) => ({ type: "range", label, def, min, max, step });
const opacity = (def = 1) => range("Opacity", def, 0, 1, 0.05);

const setPaint = (layer, prop, value) => {
  if (map.getLayer(layer)) map.setPaintProperty(layer, prop, value);
};

function reachLines(key, layer, label, base) {
  return {
    key,
    label,
    hint: "The colour shows while no run is painted on the lines.",
    props: {
      color: color(hex(base["line-color"])),
      width: range("Width ×", 1, 0.25, 4, 0.25),
      opacity: opacity(),
    },
    apply: (v) => {
      setFlowpathCustom(layer, { color: v.color, widthScale: v.width });
      setPaint(layer, "line-opacity", mapWidthStops(ORDER_FADE_OPACITY, (o) => ["*", o, v.opacity]));
    },
  };
}

export const STYLE_TARGETS = [
  reachLines("flowpaths", "flowpaths", "NextGen flowpaths", BASE_FLOWPATH_PAINT),
  reachLines("nwm", "nwm-flowlines", "NWM flowlines", BASE_NWM_PAINT),
  {
    key: "divides",
    label: "Catchment outlines",
    props: { color: color("#010101"), opacity: opacity(0.5) },
    apply: (v) =>
      setPaint("divides", "fill-outline-color", [
        "interpolate", ["linear"], ["zoom"],
        7, rgba(v.color, 0),
        14, rgba(v.color, v.opacity),
      ]),
  },
  ...HUC_LEVELS.map(({ key, label, name, color: c, width }) => ({
    key,
    group: "HUC boundaries",
    label: `${label} · ${name}`,
    props: { color: color(c), width: range("Width", width, 0.25, 8, 0.25), opacity: opacity(0.85) },
    apply: (v) => {
      const layer = hucLineLayer(key);
      setPaint(layer, "line-color", v.color);
      setPaint(layer, "line-width", v.width);
      setPaint(layer, "line-opacity", v.opacity);
    },
  })),
];

const defaults = (t) => Object.fromEntries(Object.entries(t.props).map(([k, p]) => [k, p.def]));

// What differs from the defaults: { targetKey: { prop: value } }. Only that
// is kept, so a changed default still reaches everyone who never touched that
// control.
function changedValues() {
  // Saved values of targets that aren't registered (a plugin turned off) are
  // kept as they are.
  const out = Object.fromEntries(Object.entries(saved).filter(([k]) => !STYLE_TARGETS.some((t) => t.key === k)));
  for (const t of STYLE_TARGETS) {
    if (t.session) continue;
    const d = defaults(t);
    const changed = Object.entries(values[t.key]).filter(([k, v]) => v !== d[k]);
    if (changed.length) out[t.key] = Object.fromEntries(changed);
  }
  return out;
}

// The `styles` component (ui/settings.js): remembered, but personal, so it's
// only in a link when ticked in the Share popover (mirror: false).
const styles = setting({
  key: "styles",
  label: "Map styles",
  default: {},
  mirror: false,
  encode: (v) => (Object.keys(v).length ? JSON.stringify(v) : null),
  decode: (s) => {
    const v = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? v : undefined;
  },
  summary: (v) => {
    const keys = Object.keys(v);
    const names = keys.map((k) => STYLE_TARGETS.find((t) => t.key === k)?.label ?? k);
    return keys.length ? `${keys.length} changed (${names.join(", ")})` : "defaults";
  },
  // Before the store: the same object under "mapStyles".
  legacy: () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      localStorage.removeItem(STORAGE_KEY);
      return raw && raw !== "{}" ? raw : undefined;
    } catch {
      return undefined;
    }
  },
});

let saved = styles.value;
const values = Object.fromEntries(STYLE_TARGETS.map((t) => [t.key, { ...defaults(t), ...saved[t.key] }]));
const listeners = new Set();

function save() {
  styles.set(changedValues());
  saved = styles.value;
}

// fn(): a target was registered or removed (the Map Styles panel relists).
export function onStyleTargetsChange(fn) {
  listeners.add(fn);
}

const targetsChanged = () => listeners.forEach((fn) => fn());

// Add a target at runtime: { key, label, hint?, group?, props, apply,
// session? }. Its saved values (unless `session`) apply now if the style has
// loaded, and after every style load. Returns { remove() }.
export function registerStyleTarget(t) {
  if (STYLE_TARGETS.some((x) => x.key === t.key)) throw new Error(`Style target ${t.key} registered twice`);
  STYLE_TARGETS.push(t);
  values[t.key] = { ...defaults(t), ...(t.session ? {} : saved[t.key]) };
  if (map?.style?._loaded) t.apply(values[t.key]);
  targetsChanged();
  return {
    remove() {
      const i = STYLE_TARGETS.indexOf(t);
      if (i < 0) return;
      STYLE_TARGETS.splice(i, 1);
      delete values[t.key];
      targetsChanged();
    },
  };
}

export const styleValues = (key) => values[key];
export const isStyleDefault = (key) => {
  const d = defaults(STYLE_TARGETS.find((t) => t.key === key));
  return Object.entries(values[key]).every(([k, v]) => v === d[k]);
};

export function setStyleValue(key, prop, value) {
  values[key][prop] = value;
  STYLE_TARGETS.find((t) => t.key === key).apply(values[key]);
  save();
}

export function resetStyle(key) {
  const t = STYLE_TARGETS.find((x) => x.key === key);
  values[key] = defaults(t);
  t.apply(values[key]);
  save();
}

function applyAll() {
  for (const t of STYLE_TARGETS) t.apply(values[t.key]);
}

export function setupMapStyles() {
  map.on("style.load", applyAll);
  if (map.style?._loaded) applyAll();
}
