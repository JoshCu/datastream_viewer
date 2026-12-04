// ====================================================================
// NEXRAD station dots + labels (WSR-88D and TDWR), from stations.json.
//
// The "Radar stations" layer entry shows them. Stations with scans on the
// picked date are bright, the rest grey; the chosen ones are white. Clicking
// a dot hands its ICAO to `onPick` (and opens no reach or catchment panel:
// ctx.clicks.own). The layers go through the host at the `points` and
// `point-labels` slots; their look is kept in the specs too, since the host
// re-adds them from the specs after a style change.
// ====================================================================
import stations from "./stations.json" with { type: "json" };

const SOURCE = "nexrad-sites";
export const SITE_LAYER = "nexrad-sites-dot";
const LABEL_LAYER = "nexrad-sites-label";

const coords = new Map(stations.features.map((f) => [f.properties.id, f.geometry.coordinates]));

// [lon, lat] of a station, or undefined if it isn't in the table.
export const stationCoords = (id) => coords.get(id);

let ctx = null;
let look = { available: [], selected: [] };

const dots = {
  id: SITE_LAYER,
  type: "circle",
  source: SOURCE,
  layout: { visibility: "none" },
  paint: {
    "circle-radius": ["match", ["get", "kind"], "WSR-88D", 5, 3.5],
    "circle-stroke-color": "#0a0e14",
    "circle-stroke-width": 1.5,
  },
};
const labels = {
  id: LABEL_LAYER,
  type: "symbol",
  source: SOURCE,
  minzoom: 4.5,
  layout: {
    visibility: "none",
    "text-field": ["get", "id"],
    "text-font": ["Noto Sans Regular"],
    "text-size": 11,
    "text-anchor": "top",
    "text-offset": [0, 0.6],
  },
  paint: {
    "text-color": "#e6edf5",
    "text-halo-color": "#0a0e14",
    "text-halo-width": 1.5,
  },
};

// Set a paint or layout property in the spec and, if it's on the map, there.
function setProp(spec, kind, prop, value) {
  spec[kind][prop] = value;
  const map = ctx.map;
  if (!map.getLayer(spec.id)) return;
  if (kind === "paint") map.setPaintProperty(spec.id, prop, value);
  else map.setLayoutProperty(spec.id, prop, value);
}

function applyLook() {
  const id = ["get", "id"];
  const available = ["in", id, ["literal", look.available]];
  const selected = ["in", id, ["literal", look.selected]];
  setProp(dots, "paint", "circle-color", ["case", selected, "#ffffff", available, "#00d4ff", "#556677"]);
  setProp(labels, "paint", "text-opacity", ["case", available, 1, 0.5]);
  // Lower keys win label collisions: the chosen stations, then WSR-88Ds.
  setProp(labels, "layout", "symbol-sort-key", ["case", selected, 0, ["==", ["get", "kind"], "WSR-88D"], 1, 2]);
}

export function setupSites(c, onPick) {
  ctx = c;
  ctx.layers.addSource(SOURCE, { type: "geojson", data: stations });
  ctx.layers.add(dots, "points");
  ctx.layers.add(labels, "point-labels");
  applyLook();
  ctx.clicks.own(SITE_LAYER);
  ctx.onMap("click", SITE_LAYER, (e) => onPick(e.features[0].properties.id));
  ctx.onMap("mouseenter", SITE_LAYER, () => (ctx.map.getCanvas().style.cursor = "pointer"));
  ctx.onMap("mouseleave", SITE_LAYER, () => (ctx.map.getCanvas().style.cursor = ""));
}

export function showSites(on) {
  for (const spec of [dots, labels]) setProp(spec, "layout", "visibility", on ? "visible" : "none");
}

// Highlight the stations with data on the picked date and the chosen ones
// (an array of ICAOs).
export function styleSites(available, selected) {
  look = { available, selected };
  applyLook();
}
