// ====================================================================
// Catchments on the map: the divides tiles queried by place. Core, since
// the right-click menu, forcings and the live sim's rain all need them.
//
// Queries go through FORCING_LAYER, the fill on the
// `divides` source that stays rendered whatever the forcing layer shows
// (forcings hide by opacity, not visibility, for exactly this). When
// forcings become a plugin, this fill stays with the core.
// ====================================================================
import { map } from "../state.js";
import { FORCING_LAYER } from "../config.js";

// The divides tiles start at this zoom; below it no catchments are rendered.
export const MIN_CATCHMENT_ZOOM = 4;

// The catchment feature under a screen point, if any.
export function catchmentAt(point) {
  return map.queryRenderedFeatures(point, { layers: [FORCING_LAYER] })[0] ?? null;
}

// Numeric ids (cat-N → N) of the catchments rendered in the viewport.
export function catchmentsInView() {
  const ids = new Set();
  for (const f of map.queryRenderedFeatures({ layers: [FORCING_LAYER] })) {
    if (f.id != null) ids.add(f.id);
  }
  return ids;
}
