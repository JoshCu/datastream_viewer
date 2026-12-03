// ====================================================================
// Hydrologic unit boundaries: one line layer per level over the huc.pmtiles
// source, each a layer entry (map/layers.js) in the "HUC" group, whose header
// eye hides every level and brings the same set back. The layers themselves
// are in map/basemap-style.js; the panel is ui/hucpanel.js.
// ====================================================================
import { map } from "../state.js";
import { HIDDEN_FILTER, HUC_LEVELS, hucFillLayer, hucLineLayer, hucSearchLayer } from "../config.js";
import { layerEntry, layerGroup } from "./layers.js";

// What the group eye brings back when nothing was hidden by it.
const DEFAULT_LEVELS = ["huc2", "huc4", "huc8"];

function apply(key, on) {
  if (!map?.getLayer(hucLineLayer(key))) return;
  const visibility = on ? "visible" : "none";
  map.setLayoutProperty(hucLineLayer(key), "visibility", visibility);
  map.setLayoutProperty(hucFillLayer(key), "visibility", visibility);
}

const entries = new Map(); // level key -> layer entry

export const hucEntry = (key) => entries.get(key);

export function shownHucLevels() {
  return HUC_LEVELS.filter(({ key }) => entries.get(key)?.visible);
}

// The units under a screen point, one per shown level, coarsest first:
// [{ level, huc, name }]. A unit with no name in the tiles has its code as `name`.
export function hucAt(point) {
  const shown = shownHucLevels();
  if (!shown.length) return [];
  const hits = map.queryRenderedFeatures(point, {
    layers: shown.map(({ key }) => hucFillLayer(key)),
  });
  return shown.flatMap((level) => {
    const hit = hits.find((f) => f.sourceLayer === level.key);
    return hit ? [{ level, huc: hit.properties.huc, name: hit.properties.name }] : [];
  });
}

let markedKey = null;

// Outline one unit for the search box (level key + code), or none with no
// arguments. Separate from the level toggles: it shows with them all off.
export function markHuc(key = null, huc = null) {
  if (markedKey) {
    map.setLayoutProperty(hucSearchLayer(markedKey), "visibility", "none");
    map.setFilter(hucSearchLayer(markedKey), HIDDEN_FILTER);
  }
  markedKey = key;
  if (!key) return;
  map.setFilter(hucSearchLayer(key), ["==", ["get", "huc"], huc]);
  map.setLayoutProperty(hucSearchLayer(key), "visibility", "visible");
}

// Called once from map/init.js.
export function setupHuc() {
  layerGroup({ id: "huc", label: "HUC boundaries", order: 20, eye: true, defaults: DEFAULT_LEVELS });
  for (const { key, label, name } of HUC_LEVELS) {
    entries.set(
      key,
      layerEntry({
        key,
        label: `${label} · ${name}`,
        group: "huc",
        style: key,
        show: () => apply(key, true),
        hide: () => apply(key, false),
      }),
    );
  }
}
