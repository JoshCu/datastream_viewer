// ====================================================================
// The map's layer toggle buttons (terrain, hillshade, flowpaths, NWM
// flowlines, catchments, gages, gage labels, the gage density checkbox, the HUC levels): where their state starts, and where it's
// recorded.
//
// Starting state: the URL's `layers=` (the keys that are on) when present,
// else the last-used settings, else LAYER_DEFAULTS: the `layers` component of
// the settings store (ui/settings.js), saved per key.
//
// Every change, from a click or from code (the context menu's upstream
// highlight turning catchments on, the flood panel turning terrain on), is
// written to the URL so a link reproduces the view. Only a click on the
// button is saved to localStorage, and only for that button: opening a link
// with other settings doesn't overwrite the last-used ones until you
// change something yourself.
// ====================================================================
import { setting } from "../ui/settings.js";

const LEGACY_KEY = "layerToggles";

// Also the URL's key order.
export const LAYER_DEFAULTS = {
  terrain: false,
  hillshade: false,
  flowpaths: true,
  nwm: false,
  catchments: false,
  gages: true,
  labels: false,
  density: false,
  huc2: false,
  huc4: false,
  huc6: false,
  huc8: false,
  huc10: false,
  huc12: false,
};
const KEYS = Object.keys(LAYER_DEFAULTS);

// The `layers` component (ui/settings.js): the set of keys that are on,
// saved per key.
const layers = setting({
  key: "layers",
  label: "Visible layers",
  merge: "keys",
  default: KEYS.filter((k) => LAYER_DEFAULTS[k]),
  encode: (on) => KEYS.filter((k) => on.includes(k)).join(","),
  decode: (s) => s.split(",").filter((k) => k in LAYER_DEFAULTS),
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

const initial = new Set(layers.value);

export function initialLayer(key) {
  return initial.has(key);
}

export function layerOn(key) {
  return layers.has(key);
}

// fn(): a layer's state changed, from a click or from code.
export function onLayerChange(fn) {
  layers.onChange(() => fn());
}

// Record a layer's state in the URL.
export function noteLayer(key, on) {
  layers.noteKey(key, on);
}

// A click on the layer's button: record it and remember it as last used.
export function saveLayer(key, on) {
  layers.setKey(key, on);
}
