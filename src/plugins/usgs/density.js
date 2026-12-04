// ====================================================================
// The density heatmap (the "Density" entry): the shown sites (sites.js) as a MapLibre heatmap whose colours are a real density,
// sites per 1000 km², at any zoom and latitude.
//
// MapLibre's kernel at r px from a point is
//   weight * intensity * GAUSS_COEF * exp(-4.5 r² / R²)
// (R = heatmap-radius), summed into `heatmap-density`. Over a uniform density
// D that sums to weight * intensity * GAUSS_COEF * D * π R² / 4.5, which gives
// the intensity for density 1 = the chosen full scale.
//
// For that to hold everywhere:
// - R is fixed on the ground, doubling per zoom, down to MIN_RADIUS_PX. Under
//   that the ¼-resolution kernel buffer aliases, so R stays put on screen, and
//   as it grows on the ground the intensity falls to match.
// - R is in Mercator pixels, whose ground size shrinks with cos(latitude). R is
//   set for REF_LAT, and each point's weight undoes the difference in area.
// ====================================================================
import { HIDDEN_FILTER } from "../../config.js";
import { DENSITY_SOURCE, DENSITY_LAYER } from "./constants.js";
import { colormapColors } from "../../color/colormaps.js";
import { getCatalog, onCatalogChange } from "./catalog.js";
import { filteredMasks, siteFilter, onSiteFilterChange } from "./sites.js";

const SETTINGS_KEY = "usgs-density-settings";
const GAUSS_COEF = 0.3989422804014327; // MapLibre's heatmap shader
const KERNEL_FALLOFF = 4.5; // 0.5 * 3², likewise
const METRES_PER_PX_Z0 = 40075016.686 / 512; // at the equator
const REF_LAT = 39; // about the middle of CONUS
const REF_COS = Math.cos((REF_LAT * Math.PI) / 180);
const MIN_RADIUS_PX = 16;
const TOP_ZOOM = 12; // the layer's maxzoom
// A site's kernel is wider than the view well before this: fade to the dots.
const FADE_ZOOM = 10;
const OPACITY = 0.75;

const colors = colormapColors("icefire");
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ");

// Low → high, fading in from nothing so empty country keeps its basemap.
export const DENSITY_RAMP = [`rgba(${rgb(colors[0])}, 0)`, ...colors.slice(1)];

const settings = loadSettings();

function loadSettings() {
  const defaults = { radiusKm: 25, maxPer1000: 10 };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") };
  } catch {
    return defaults;
  }
}

export function densitySettings() {
  return { ...settings };
}

// The density one site on its own reaches at its centre, in sites per
// 1000 km², to two figures: what the colours should be read against, since a
// small radius makes even a lone site look dense.
export function loneSitePeak(radiusKm) {
  return Number(((1000 * KERNEL_FALLOFF) / (Math.PI * radiusKm ** 2)).toPrecision(2));
}

// Any subset of { radiusKm, maxPer1000 }.
export function setDensity(patch) {
  Object.assign(settings, patch);
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: it still applies for this session.
  }
  applyPaint();
}

// The plugin's layer entry (usgs.density; `density` before the plugin).
let entry = null;
let ctx = null;
const EMPTY = { type: "FeatureCollection", features: [] };
// The host re-adds the source and layer from these after a style switch, so
// what's set on the map is set here too.
const sourceSpec = { type: "geojson", data: EMPTY, maxzoom: 3 };
const layerSpec = {
  id: DENSITY_LAYER,
  type: "heatmap",
  source: DENSITY_SOURCE,
  maxzoom: 12,
  filter: HIDDEN_FILTER,
  layout: { visibility: "none" },
  paint: {},
};

function setPaint(prop, value) {
  layerSpec.paint[prop] = value;
  if (ctx?.map.getLayer(DENSITY_LAYER)) ctx.map.setPaintProperty(DENSITY_LAYER, prop, value);
}
const visible = () => !!entry?.visible;

export const densityEntry = () => entry;

// ---- Paint ----------------------------------------------------------------

function applyPaint() {
  const { radiusKm, maxPer1000 } = settings;
  // Where R on the ground reaches MIN_RADIUS_PX; below it R holds on screen.
  const radiusPxZ0 = (radiusKm * 1000) / (METRES_PER_PX_Z0 * REF_COS);
  const holdZoom = Math.log2(MIN_RADIUS_PX / radiusPxZ0);
  const intensity = KERNEL_FALLOFF / (GAUSS_COEF * Math.PI * radiusKm ** 2 * (maxPer1000 / 1000));

  setPaint("heatmap-weight", ["get", "w"]);
  setPaint("heatmap-radius", [
    "interpolate", ["exponential", 2], ["zoom"],
    holdZoom, MIN_RADIUS_PX,
    TOP_ZOOM, MIN_RADIUS_PX * 2 ** (TOP_ZOOM - holdZoom),
  ]);
  // Ground radius halves per zoom in until holdZoom, so its area quarters.
  setPaint("heatmap-intensity", [
    "interpolate", ["exponential", 4], ["zoom"],
    0, intensity * 4 ** -holdZoom,
    holdZoom, intensity,
  ]);
  setPaint("heatmap-color", [
    "interpolate", ["linear"], ["heatmap-density"],
    ...DENSITY_RAMP.flatMap((color, i) => [i / (DENSITY_RAMP.length - 1), color]),
  ]);
  setPaint("heatmap-opacity", [
    "interpolate", ["linear"], ["zoom"],
    FADE_ZOOM, OPACITY,
    TOP_ZOOM, 0,
  ]);
}

// ---- Data -----------------------------------------------------------------

function toGeoJSON(catalog, masks) {
  const features = [];
  catalog.sites.forEach((site, i) => {
    if (!masks[i]) return;
    const areaScale = (REF_COS / Math.cos((site.lat * Math.PI) / 180)) ** 2;
    features.push({
      type: "Feature",
      properties: { f: masks[i], w: areaScale },
      geometry: { type: "Point", coordinates: [site.lon, site.lat] },
    });
  });
  return { type: "FeatureCollection", features };
}

// The source and filter only follow the panel while the layer is on.
let installedFor = null;
function apply() {
  if (!ctx) return;
  const map = ctx.map;
  layerSpec.layout.visibility = visible() ? "visible" : "none";
  if (map.getLayer(DENSITY_LAYER)) map.setLayoutProperty(DENSITY_LAYER, "visibility", layerSpec.layout.visibility);
  if (!visible()) return;
  layerSpec.filter = siteFilter();
  if (map.getLayer(DENSITY_LAYER)) map.setFilter(DENSITY_LAYER, layerSpec.filter);
  const masks = filteredMasks();
  if (!masks || masks === installedFor) return;
  installedFor = masks;
  sourceSpec.data = toGeoJSON(getCatalog(), masks);
  map.getSource(DENSITY_SOURCE)?.setData(sourceSpec.data);
}

export function setupDensity(c) {
  ctx = c;
  // Its own source for the low maxzoom: a heatmap only draws the points of
  // tiles in view, so at z3 a kernel only goes missing near a tile's edge.
  ctx.layers.addSource(DENSITY_SOURCE, sourceSpec);
  // Under the rivers, so the network reads through it.
  applyPaint();
  ctx.layers.add(layerSpec, "under-rivers");
  entry = ctx.layers.entry({
    id: "density",
    legacyKey: "density", // `layers=density` before the plugin
    label: "Density",
    show: apply,
    hide: apply,
  });
  onSiteFilterChange(apply);
  onCatalogChange(apply);
}
