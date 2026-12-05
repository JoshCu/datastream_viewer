// ====================================================================
// User style choices for the map's own layers: a registry of targets, each
// with its controls' defaults and an apply(values) that paints them. Saved as
// the `styles` setting (ui/settings.js) and re-applied after a style load.
//
// The core's targets are STYLE_TARGETS' first entries; plugins add theirs at
// runtime through ctx.style.target (plugins/host.js → registerStyleTarget),
// keyed "<plugin>.<key>". A `session: true` target isn't saved (a
// GeoPackage table, whose package only exists while it's loaded). A
// `legacy` key is where its values were saved before (the HUC levels, before
// their plugin): they move to the target's key when it registers.
//
// A target with a `group` is listed under that group's heading in the panel
// (a plugin's title), as the plugin spec lists targets by owner.
//
// A target that names its map `layers` (ids, or a function giving them) also
// gets an **advanced** editor (ui/styleadvanced.js): those layers as
// style-spec JSON (map.getStyle(), less `visibility`, which layer entries
// own). What the user changes there is kept as overrides in the target's
// values (`advanced`: { layerId: { paint, layout, filter, minzoom, maxzoom } },
// null meaning "removed"), saved like the rest and applied after the
// target's own apply(), so they win over its controls. Each overridden
// property's value from before the first override is kept (`baselines`), so
// removing an override or resetting the target puts it back.
// ====================================================================
import { map } from "../state.js";
import { setting } from "../ui/settings.js";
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
    layers: [layer],
    // A run and the live sim paint these (map/flowpathstyle.js), so an
    // override would fight them: the controls above are the way in.
    locked: ["line-color", "line-width"],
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
    layers: ["divides"],
    props: { color: color("#010101"), opacity: opacity(0.5) },
    apply: (v) =>
      setPaint("divides", "fill-outline-color", [
        "interpolate", ["linear"], ["zoom"],
        7, rgba(v.color, 0),
        14, rgba(v.color, v.opacity),
      ]),
  },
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
  if (!t.session && t.legacy && saved[t.legacy] && !saved[t.key]) {
    const { [t.legacy]: moved, ...rest } = saved;
    saved = { ...rest, [t.key]: moved };
    styles.set(saved);
  }
  values[t.key] = { ...defaults(t), ...(t.session ? {} : saved[t.key]) };
  if (map?.style?._loaded) applyTarget(t);
  targetsChanged();
  return {
    remove() {
      const i = STYLE_TARGETS.indexOf(t);
      if (i < 0) return;
      STYLE_TARGETS.splice(i, 1);
      delete values[t.key];
      baselines.delete(t.key);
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
  applyTarget(STYLE_TARGETS.find((t) => t.key === key));
  save();
}

// Back to the defaults, advanced overrides included.
export function resetStyle(key) {
  const t = STYLE_TARGETS.find((x) => x.key === key);
  values[key] = defaults(t);
  applyTarget(t);
  save();
}

function applyAll() {
  for (const t of STYLE_TARGETS) applyTarget(t);
}

export function setupMapStyles() {
  map.on("style.load", () => {
    // The layers are new: what was overridden on the old ones is gone.
    baselines.clear();
    applyAll();
  });
  // A plugin's layers are re-added after this module's style.load: overrides
  // whose layers were missing then go on as the layers arrive.
  map.on("styledata", retryPending);
  if (map.style?._loaded) applyAll();
}

// Targets with an override whose layer wasn't on the map yet.
const pending = new Set();

function retryPending() {
  for (const key of pending) {
    const t = STYLE_TARGETS.find((x) => x.key === key);
    if (!t) pending.delete(key);
    else if (overrides(values[key].advanced).every(([id]) => map.getLayer(id))) applyTarget(t);
  }
}

// ---- Advanced: the target's layers as style JSON ----------------------

export const STYLE_SPEC_URL = "https://maplibre.org/maplibre-style-spec/";

// targetKey -> Map("layer\u0000kind\u0000prop" -> value before the first override)
const baselines = new Map();

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const findTarget = (key) => STYLE_TARGETS.find((t) => t.key === key);

// The layer ids a target styles, those on the map now.
export function targetLayerIds(key) {
  const t = findTarget(key);
  const ids = typeof t?.layers === "function" ? t.layers() : t?.layers ?? [];
  return ids.filter((id) => map?.getLayer(id));
}

export const hasAdvancedStyle = (key) => !!findTarget(key)?.layers;

// The target's layers as they are now, as style-spec layer objects without
// `visibility` (the layers menu's).
export function advancedStyleJson(key) {
  const ids = new Set(targetLayerIds(key));
  return map
    .getStyle()
    .layers.filter((l) => ids.has(l.id))
    .map(({ layout, ...rest }) => {
      const { visibility, ...own } = layout ?? {};
      return Object.keys(own).length ? { ...rest, layout: own } : rest;
    });
}

// One property of a layer, read or written: kind is "paint", "layout",
// "filter", "minzoom" or "maxzoom". A null value removes it (the spec's
// default). `validate`: the map is made with validateStyle off.
function readProp(id, kind, prop) {
  if (kind === "paint") return map.getPaintProperty(id, prop);
  if (kind === "layout") return map.getLayoutProperty(id, prop);
  if (kind === "filter") return map.getFilter(id);
  return map.getLayer(id)[kind];
}

function writeProp(id, kind, prop, value) {
  const v = value ?? undefined;
  const opts = { validate: true };
  if (kind === "paint") map.setPaintProperty(id, prop, v, opts);
  else if (kind === "layout") map.setLayoutProperty(id, prop, v, opts);
  else if (kind === "filter") map.setFilter(id, v ?? null, opts);
  else {
    const layer = map.getLayer(id);
    const min = kind === "minzoom" ? v ?? 0 : layer.minzoom ?? 0;
    const max = kind === "maxzoom" ? v ?? 24 : layer.maxzoom ?? 24;
    map.setLayerZoomRange(id, min, max);
  }
}

// [layerId, kind, prop, value] for each override of a target.
function overrides(adv) {
  const out = [];
  for (const [id, o] of Object.entries(adv ?? {})) {
    for (const kind of ["paint", "layout"]) {
      for (const [prop, v] of Object.entries(o[kind] ?? {})) out.push([id, kind, prop, v]);
    }
    for (const kind of ["filter", "minzoom", "maxzoom"]) if (kind in o) out.push([id, kind, kind, o[kind]]);
  }
  return out;
}

// Put back what the target's overrides replaced, then its own apply(), then
// the overrides, remembering what each replaces.
function applyTarget(t) {
  const base = baselines.get(t.key);
  if (base) {
    for (const [k, v] of base) {
      const [id, kind, prop] = k.split("\u0000");
      if (map.getLayer(id)) writeProp(id, kind, prop, v);
    }
    baselines.delete(t.key);
  }
  t.apply(values[t.key]);
  pending.delete(t.key);
  const list = overrides(values[t.key].advanced);
  if (!list.length) return;
  const kept = new Map();
  for (const [id, kind, prop, v] of list) {
    if (!map.getLayer(id)) {
      pending.add(t.key);
      continue;
    }
    const k = [id, kind, prop].join("\u0000");
    if (!kept.has(k)) kept.set(k, structuredClone(readProp(id, kind, prop)) ?? null);
    writeProp(id, kind, prop, v);
  }
  baselines.set(t.key, kept);
}

// Run fn and collect the map's errors it raises (validation is reported as
// "error" events, not thrown).
function mapErrors(fn) {
  const errors = [];
  const onError = (e) => errors.push(e.error?.message ?? String(e.error ?? e));
  map.on("error", onError);
  try {
    fn();
  } catch (err) {
    errors.push(err.message ?? String(err));
  } finally {
    map.off("error", onError);
  }
  return errors;
}

// The user's edit of advancedStyleJson(key): what differs from `base` (the
// JSON the editor was filled with, so a control moved since doesn't read as
// an edit) becomes overrides, added to the ones already there. Returns a list
// of problems; nothing is changed if there are any.
export function setAdvancedStyle(key, edited, base = advancedStyleJson(key)) {
  const t = findTarget(key);
  if (!t) return ["This style target is gone"];
  const list = Array.isArray(edited) ? edited : [edited];
  const live = new Set(targetLayerIds(key));
  const current = new Map(base.filter((l) => live.has(l?.id)).map((l) => [l.id, l]));
  const prev = values[key].advanced;
  const next = structuredClone(prev ?? {});
  const problems = [];
  for (const l of list) {
    const c = l && typeof l === "object" ? current.get(l.id) : null;
    if (!c) {
      problems.push(`No layer "${l?.id}" here: the ids are ${[...current.keys()].join(", ")}`);
      continue;
    }
    for (const k of ["type", "source", "source-layer"]) {
      if (!same(l[k], c[k])) problems.push(`${l.id}: its "${k}" can't be changed`);
    }
    const o = next[l.id] ?? {};
    for (const kind of ["paint", "layout"]) {
      const a = c[kind] ?? {};
      const b = l[kind] ?? {};
      if (typeof b !== "object" || Array.isArray(b)) {
        problems.push(`${l.id}: "${kind}" must be an object`);
        continue;
      }
      for (const prop of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (prop === "visibility" || same(a[prop], b[prop])) continue;
        if (t.locked?.includes(prop)) {
          problems.push(`${l.id}: "${prop}" is set by the controls above (and by a run's colouring), not here`);
          continue;
        }
        (o[kind] ??= {})[prop] = prop in b ? b[prop] : null;
      }
    }
    for (const kind of ["filter", "minzoom", "maxzoom"]) {
      if (!same(c[kind], l[kind])) o[kind] = l[kind] ?? null;
    }
    if (Object.keys(o).length) next[l.id] = o;
  }
  // A property MapLibre doesn't know for that layer type throws on reading,
  // with a message that doesn't say which.
  for (const [id, kind, prop] of overrides(next)) {
    if (kind !== "paint" && kind !== "layout") continue;
    try {
      readProp(id, kind, prop);
    } catch {
      problems.push(`${id}: "${prop}" isn't a ${kind} property of a ${map.getLayer(id)?.type} layer`);
    }
  }
  if (problems.length) return problems;
  const set = (adv) => {
    if (adv && Object.keys(adv).length) values[key].advanced = adv;
    else delete values[key].advanced;
  };
  set(next);
  const errors = mapErrors(() => applyTarget(t));
  if (errors.length) {
    set(prev);
    mapErrors(() => applyTarget(t));
    return errors;
  }
  save();
  return [];
}

// Drop the target's advanced overrides only (its controls stay).
export function clearAdvancedStyle(key) {
  const t = findTarget(key);
  if (!t || !values[key].advanced) return;
  delete values[key].advanced;
  applyTarget(t);
  save();
}

export const hasAdvancedOverrides = (key) => !!values[key]?.advanced;
