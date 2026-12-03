// ====================================================================
// The old layer-toggle API, kept over the `layers` component (map/layers.js)
// for the toggles that aren't layer entries yet (the HUC levels, the gage
// density). Keys with an entry go through it.
// ====================================================================
import { layersSetting as layers, getLayerEntry } from "./layers.js";

const initial = new Set(layers.value);

export function initialLayer(key) {
  return getLayerEntry(key)?.visible ?? initial.has(key);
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
  const e = getLayerEntry(key);
  if (e) e.set(on);
  else layers.noteKey(key, on);
}

// A click on the layer's button: record it and remember it as last used.
export function saveLayer(key, on) {
  const e = getLayerEntry(key);
  if (e) e.setByUser(on);
  else layers.setKey(key, on);
}
