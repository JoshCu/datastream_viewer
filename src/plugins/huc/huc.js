// ====================================================================
// Hydrologic unit boundaries over huc.pmtiles (one source-layer per level,
// each with `huc`, a string keeping its leading zeros, and `name`): per
// level a line layer and an invisible fill (what the hover reads), and a
// layer entry in the plugin's group, whose header eye hides every level and
// brings the same set back. The searched-for unit is outlined by its own
// layer per level, separate from the toggles. The source fetches no tiles
// while every level and the outline are off. Each level's line has a style
// target (colour, width, opacity).
// ====================================================================
import { HIDDEN_FILTER } from "../../config.js";

// `key` is the level's source-layer; `minzoom` is where its tiles start.
export const HUC_LEVELS = [
  { key: "huc2", label: "HUC 2", name: "Region", minzoom: 0, color: "#6a1b9a", width: 3 },
  { key: "huc4", label: "HUC 4", name: "Subregion", minzoom: 3, color: "#ad1457", width: 2.5 },
  { key: "huc6", label: "HUC 6", name: "Basin", minzoom: 4, color: "#d84315", width: 2 },
  { key: "huc8", label: "HUC 8", name: "Subbasin", minzoom: 5, color: "#2e7d32", width: 1.5 },
  { key: "huc10", label: "HUC 10", name: "Watershed", minzoom: 7, color: "#00838f", width: 1 },
  { key: "huc12", label: "HUC 12", name: "Subwatershed", minzoom: 8, color: "#546e7a", width: 0.75 },
];
const SOURCE = "huc";
const TILES = "pmtiles://https://communityhydrofabric.s3.us-east-1.amazonaws.com/map/pmtiles/huc.pmtiles";
const lineLayer = (key) => `${key}-line`;
const fillLayer = (key) => `${key}-fill`;
const searchLayer = (key) => `${key}-search`;

let ctx = null;
const entries = new Map(); // level key -> layer entry
// Opening the panel with no level on shows these (the group's `defaults`
// in index.js).
const PANEL_LEVELS = ["huc2", "huc4", "huc8"];
const specs = new Map(); // layer id -> spec (the host re-adds from these)

export const hucEntry = (key) => entries.get(key);

export function shownHucLevels() {
  return HUC_LEVELS.filter(({ key }) => entries.get(key)?.visible);
}

// Set a layer's paint / layout / filter in its spec and, if it's on the map,
// there too.
function setProp(id, kind, prop, value) {
  const spec = specs.get(id);
  const map = ctx.map;
  if (kind === "filter") spec.filter = value;
  else spec[kind][prop] = value;
  if (!map.getLayer(id)) return;
  if (kind === "paint") map.setPaintProperty(id, prop, value);
  else if (kind === "layout") map.setLayoutProperty(id, prop, value);
  else map.setFilter(id, value);
}

function add(spec, slot) {
  specs.set(spec.id, spec);
  ctx.layers.add(spec, slot);
}

function apply(key, on) {
  const visibility = on ? "visible" : "none";
  setProp(lineLayer(key), "layout", "visibility", visibility);
  setProp(fillLayer(key), "layout", "visibility", visibility);
}

// The units under a screen point, one per shown level, coarsest first:
// [{ level, huc, name }]. A unit with no name in the tiles has its code as `name`.
export function hucAt(point) {
  const shown = shownHucLevels().filter(({ key }) => ctx.map.getLayer(fillLayer(key)));
  if (!shown.length) return [];
  const hits = ctx.map.queryRenderedFeatures(point, { layers: shown.map(({ key }) => fillLayer(key)) });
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
    setProp(searchLayer(markedKey), "layout", "visibility", "none");
    setProp(searchLayer(markedKey), "filter", null, HIDDEN_FILTER);
  }
  markedKey = key;
  if (!key) return;
  setProp(searchLayer(key), "filter", null, ["==", ["get", "huc"], huc]);
  setProp(searchLayer(key), "layout", "visibility", "visible");
}

export function setupHuc(c) {
  ctx = c;
  ctx.layers.addSource(SOURCE, { type: "vector", url: TILES });
  // Under the rivers, the coarsest on top where levels share a line.
  for (const { key, minzoom, color, width } of HUC_LEVELS.toReversed()) {
    const common = { source: SOURCE, "source-layer": key, minzoom };
    add(
      {
        ...common,
        id: fillLayer(key),
        type: "fill",
        layout: { visibility: "none" },
        paint: { "fill-color": "#000000", "fill-opacity": 0 },
      },
      "under-rivers",
    );
    add(
      {
        ...common,
        id: lineLayer(key),
        type: "line",
        layout: { visibility: "none", "line-cap": "round", "line-join": "round" },
        paint: { "line-color": color, "line-width": width, "line-opacity": 0.85 },
      },
      "under-rivers",
    );
  }
  // The searched-for unit, with the catchment search outline.
  for (const { key, minzoom } of HUC_LEVELS) {
    add(
      {
        id: searchLayer(key),
        type: "line",
        source: SOURCE,
        "source-layer": key,
        minzoom,
        filter: HIDDEN_FILTER,
        layout: { visibility: "none" },
        paint: { "line-color": "#ffaa00", "line-width": 3, "line-dasharray": [2, 1] },
      },
      "boundaries",
    );
  }

  for (const { key, label, name, color, width } of HUC_LEVELS) {
    ctx.style.target({
      key,
      legacy: key, // saved under its bare key before the plugin
      label: `${label} · ${name}`,
      layers: [lineLayer(key)],
      props: {
        color: { type: "color", label: "Colour", def: color },
        width: { type: "range", label: "Width", def: width, min: 0.25, max: 8, step: 0.25 },
        opacity: { type: "range", label: "Opacity", def: 0.85, min: 0, max: 1, step: 0.05 },
      },
      apply: (v) => {
        setProp(lineLayer(key), "paint", "line-color", v.color);
        setProp(lineLayer(key), "paint", "line-width", v.width);
        setProp(lineLayer(key), "paint", "line-opacity", v.opacity);
      },
    });
    entries.set(
      key,
      ctx.layers.entry({
        id: key,
        legacyKey: key, // `layers=huc2` before the plugin
        label: `${label} · ${name}`,
        style: key,
        withPanel: () => PANEL_LEVELS.includes(key) && ![...entries.values()].some((e) => e.chosen),
        show: () => apply(key, true),
        hide: () => apply(key, false),
      }),
    );
  }
}
