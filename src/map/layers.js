// ====================================================================
// Layer entries: everything drawn on the map without a time axis, each a
// row with an eye in the layers menu (ui/layersmenu.js). Time-series data
// (a run, forcings, rain, radar) is a timeline track instead, with its own
// eye (docs/plugins.md, "Layers menu").
//
//   const e = layerEntry({
//     key: "catchments",       // the `layers=` key
//     label: "Catchments",
//     group: "networks",       // a layerGroup id
//     default: false,          // visible on a first visit
//     show() {}, hide() {},    // draw / stop drawing; called once the map
//                              // has loaded, and on every change after
//     available: () => true,   // false greys the row out, with `hint`
//     hint: "",
//     style: "flowpaths",      // a style target (map/mapstyles.js key, or an
//                              // inline one: ui/stylewindow.js) for the gear
//     persist: true,           // false: not in layers= and not saved
//   });
//   e.visible;  e.set(on);     // a change made by code: in the URL, not saved
//   e.toggle();                // the eye: an app change, saved
//   e.onChange(fn);  e.remove();
//
// Visibility is the `layers` component of the settings store
// (ui/settings.js): the URL's `layers=` when present, else the user's saved
// choice for that key, else the entry's default. Only the eye saves, and only
// that key, so opening a link doesn't overwrite someone's usual layers.
//
// Groups are the menu's headings. A group with `eye: true` gets a header eye
// that hides all its entries and later restores the same set (the HUC levels),
// or, given `visible()` / `toggle()`, does what those say (a GeoPackage's
// switch). A group with a `parent` is listed inside that group (a package
// under "GeoPackages"); removeLayerGroup() drops one with its entries.
// ====================================================================
import { map } from "../state.js";
import { setting } from "../ui/settings.js";

const LEGACY_KEY = "layerToggles";

const entries = new Map(); // key -> entry, in registration order
const appliers = new WeakMap(); // entry -> () => show() or hide()
const groups = new Map(); // id -> { id, label, order, eye, restore }
const listeners = new Set();
let ready = false;

// The `layers` component: the set of keys that are on, saved per key. Each
// entry declares its own default as it registers.
const layers = setting({
  key: "layers",
  label: "Visible layers",
  merge: "keys",
  default: [],
  encode: (on) => {
    const known = [...entries.keys()].filter((k) => on.includes(k));
    return [...known, ...on.filter((k) => !entries.has(k))].join(",");
  },
  decode: (s) => s.split(",").filter(Boolean),
  summary: (on) => [...on].map((k) => entries.get(k)?.label ?? k).join(", ") || "none",
  // Before the store: { key: bool } under "layerToggles".
  legacy: () => {
    try {
      const saved = JSON.parse(localStorage.getItem(LEGACY_KEY) || "null");
      localStorage.removeItem(LEGACY_KEY);
      return saved && typeof saved === "object" ? saved : undefined;
    } catch {
      return undefined;
    }
  },
});

export const layersSetting = layers;

function changed() {
  for (const fn of listeners) fn();
}

// Something an entry's `available()` reads changed: redraw the menu.
export function refreshLayerEntries() {
  changed();
}

// fn(): an entry or group was added, removed, shown or hidden.
export function onLayerEntriesChange(fn) {
  listeners.add(fn);
}

// `defaults`: the keys a group eye turns on when it has nothing to restore.
export function layerGroup({ id, label, order = 100, eye = false, defaults = null, parent = null, visible, toggle }) {
  const g = { id, label, order, eye, defaults, parent, visible, toggle };
  if (!groups.has(id)) groups.set(id, { ...g, restore: null });
  else Object.assign(groups.get(id), g);
  changed();
  return groups.get(id);
}

export function removeLayerGroup(id) {
  for (const e of layerEntries()) if (e.group === id) e.remove();
  groups.delete(id);
  changed();
}

export function layerEntry(opts) {
  const {
    key,
    label,
    group,
    show = () => {},
    hide = () => {},
    available = () => true,
    hint = "",
    style,
    persist = true,
    legacyKey,
  } = opts;
  if (entries.has(key)) throw new Error(`Layer entry ${key} registered twice`);
  let visible;
  // Saved or linked under an older key (`layers=huc2` before the plugin).
  if (persist && legacyKey) layers.renameKey(legacyKey, key);
  if (persist) {
    layers.declareKey(key, !!opts.default);
    visible = layers.has(key);
  } else {
    visible = !!opts.default;
  }
  const own = new Set();

  const apply = () => (visible ? show() : hide());

  const e = {
    key,
    label,
    group,
    hint,
    style,
    persist,
    available,
    get visible() {
      return visible;
    },
    // From code: recorded in the URL, not saved.
    set(on) {
      on = !!on;
      if (persist) layers.noteKey(key, on);
      if (on === visible) return;
      visible = on;
      if (ready) apply();
      for (const fn of own) fn(visible);
      changed();
    },
    // The eye: an app change, saved.
    setByUser(on) {
      e.set(on);
      if (persist) layers.setKey(key, !!on);
    },
    toggle() {
      e.setByUser(!visible);
    },
    onChange(fn) {
      own.add(fn);
    },
    remove() {
      // Not visible from here on, so a hide() that reads `visible` hides.
      if (visible) {
        visible = false;
        if (ready) hide();
      }
      entries.delete(key);
      changed();
    },
  };
  entries.set(key, e);
  appliers.set(e, apply);
  if (ready) apply();
  changed();
  return e;
}

export const layerEntries = () => [...entries.values()];
export const layerGroups = () => [...groups.values()].sort((a, b) => a.order - b.order);
export const getLayerEntry = (key) => entries.get(key) ?? null;

// A group header's eye: on while any of its entries shows. Off hides them
// all and remembers which were on; on restores those (or the group's
// defaults, if nothing was remembered).
export function groupVisible(id) {
  const g = groups.get(id);
  if (g?.visible) return g.visible();
  return layerEntries().some((e) => e.group === id && e.visible);
}

export function toggleGroup(id) {
  const g = groups.get(id);
  if (g.toggle) {
    g.toggle();
    changed();
    return;
  }
  const members = layerEntries().filter((e) => e.group === id);
  if (groupVisible(id)) {
    g.restore = members.filter((e) => e.visible).map((e) => e.key);
    for (const e of members) e.setByUser(false);
  } else {
    const keys = g.restore ?? g.defaults ?? [];
    const on = keys.length ? members.filter((e) => keys.includes(e.key)) : members.slice(0, 1);
    for (const e of on) e.setByUser(true);
  }
}

// Apply every entry's starting state once the style's layers exist (both
// ways: the style's own visibility may differ from an entry's default).
// Entries registered after that apply as they register.
export function setupLayerEntries() {
  const start = () => {
    ready = true;
    for (const e of entries.values()) {
      if (e.persist) layers.noteKey(e.key, e.visible);
      appliers.get(e)();
    }
    changed();
  };
  if (map.loaded()) start();
  else map.once("load", start);
}
