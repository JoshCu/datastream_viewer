// ====================================================================
// Uploaded GeoPackages on the map.
//
// Each package is parsed once in the parse pool (the plugin's worker task,
// worker/gpkg.js) into one lon/lat GeoJSON per feature table. Every table
// becomes a GeoJSON source with a fill, a line and a circle layer, each
// filtered by geometry type, so a table of mixed geometry needs no special
// case. They sit at the `under-rivers` slot, so a run stays on top. A table
// shows while both it and its package are switched on.
//
// Each table keeps a `style` ({ color, opacity, width, radius }) that
// applyGpkgStyle() paints, so a style editor only has to change that. The
// host re-adds the layers after a style change and the paint and visibility
// are applied again then. plugin.js owns the DOM; it listens through
// onGpkgChange.
// ====================================================================
import { SERIES_COLORS } from "../../config.js";

let ctx;
let map;

const packages = []; // { id, name, visible, layers: [{ key, name, count, kinds, bbox, visible, style, geojson }] }
const listeners = new Set();
let nextId = 1;
let colorIndex = 0;

export const listGpkgs = () => packages;
export const isGpkgFile = (file) => /\.gpkg$/i.test(file.name);

export function onGpkgChange(fn) {
  listeners.add(fn);
}

function emit() {
  for (const fn of listeners) fn();
}

const sourceId = (pkg, layer) => `gpkg-${pkg.id}-${layer.key}`;
const layerIds = (pkg, layer) => {
  const src = sourceId(pkg, layer);
  return { fill: `${src}-fill`, line: `${src}-line`, circle: `${src}-circle` };
};

// A table's map layers, for its style target's advanced editor.
export const gpkgLayerIds = (id, key) => Object.values(layerIds({ id }, { key }));

const isPolygon = ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false];
const isLineOrPolygon = [
  "match", ["geometry-type"],
  ["LineString", "MultiLineString", "Polygon", "MultiPolygon"], true, false,
];
const isPoint = ["match", ["geometry-type"], ["Point", "MultiPoint"], true, false];

function defaultStyle() {
  const color = SERIES_COLORS[colorIndex++ % SERIES_COLORS.length];
  return { color, opacity: 0.25, width: 1.5, radius: 4 };
}

// Through the host, which adds them once the style has loaded and again
// after a style change.
function addToMap(pkg, layer) {
  const src = sourceId(pkg, layer);
  ctx.layers.addSource(src, { type: "geojson", data: layer.geojson });
  const ids = layerIds(pkg, layer);
  ctx.layers.add({ id: ids.fill, type: "fill", source: src, filter: isPolygon }, "under-rivers");
  ctx.layers.add({ id: ids.line, type: "line", source: src, filter: isLineOrPolygon }, "under-rivers");
  ctx.layers.add({ id: ids.circle, type: "circle", source: src, filter: isPoint }, "under-rivers");
  ctx.whenStyleReady(() => {
    applyGpkgStyle(pkg, layer);
    syncVisibility(pkg, layer);
  });
}

function removeFromMap(pkg, layer) {
  for (const id of Object.values(layerIds(pkg, layer))) ctx.layers.remove(id);
  ctx.layers.remove(sourceId(pkg, layer));
}

export function applyGpkgStyle(pkg, layer) {
  const ids = layerIds(pkg, layer);
  if (!map.getLayer(ids.fill)) return;
  const { color, opacity, width, radius } = layer.style;
  map.setPaintProperty(ids.fill, "fill-color", color);
  map.setPaintProperty(ids.fill, "fill-opacity", opacity);
  map.setPaintProperty(ids.line, "line-color", color);
  map.setPaintProperty(ids.line, "line-width", width);
  map.setPaintProperty(ids.circle, "circle-color", color);
  map.setPaintProperty(ids.circle, "circle-radius", radius);
  map.setPaintProperty(ids.circle, "circle-stroke-color", "#ffffff");
  map.setPaintProperty(ids.circle, "circle-stroke-width", 1);
}

// A table's style controls, keyed like a STYLE_TARGETS entry's props (the Map
// Styles panel and the style window).
export const GPKG_STYLE_PROPS = {
  color: { type: "color", label: "Colour" },
  opacity: { type: "range", label: "Fill opacity", min: 0, max: 1, step: 0.05 },
  width: { type: "range", label: "Line width", min: 0, max: 8, step: 0.25 },
  radius: { type: "range", label: "Point radius", min: 1, max: 16, step: 0.5 },
};

// The style editor's way in: merge `patch` into a table's style and repaint.
export function setGpkgLayerStyle(id, key, patch) {
  const pkg = packages.find((p) => p.id === id);
  const layer = pkg?.layers.find((l) => l.key === key);
  if (!layer) return;
  Object.assign(layer.style, patch);
  applyGpkgStyle(pkg, layer);
  emit();
}

function syncVisibility(pkg, layer) {
  const v = pkg.visible && layer.visible ? "visible" : "none";
  for (const id of Object.values(layerIds(pkg, layer))) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", v);
  }
}

// Parse `file` and put every feature table on the map. Resolves with the package.
export async function addGpkgFile(file) {
  const buffer = await file.arrayBuffer();
  const { layers } = await ctx.worker.run("gpkg", { buffer }, [buffer]);
  const pkg = {
    id: nextId++,
    name: file.name,
    visible: true,
    layers: layers.map((l, k) => ({ ...l, key: k, visible: true, style: defaultStyle() })),
  };
  packages.push(pkg);
  for (const layer of pkg.layers) addToMap(pkg, layer);
  emit();
  return pkg;
}

export function removeGpkg(id) {
  const i = packages.findIndex((p) => p.id === id);
  if (i < 0) return;
  const [pkg] = packages.splice(i, 1);
  for (const layer of pkg.layers) removeFromMap(pkg, layer);
  emit();
}

export function setGpkgVisible(id, on) {
  const pkg = packages.find((p) => p.id === id);
  if (!pkg) return;
  pkg.visible = on;
  for (const layer of pkg.layers) syncVisibility(pkg, layer);
  emit();
}

export function setGpkgLayerVisible(id, key, on) {
  const pkg = packages.find((p) => p.id === id);
  const layer = pkg?.layers.find((l) => l.key === key);
  if (!layer) return;
  layer.visible = on;
  syncVisibility(pkg, layer);
  emit();
}

// Frame a package, or one of its tables.
export function fitGpkg(id, key = null) {
  const pkg = packages.find((p) => p.id === id);
  if (!pkg) return;
  const boxes = pkg.layers.filter((l) => key === null || l.key === key).map((l) => l.bbox).filter(Boolean);
  if (!boxes.length) return;
  const w = Math.min(...boxes.map((b) => b[0]));
  const s = Math.min(...boxes.map((b) => b[1]));
  const e = Math.max(...boxes.map((b) => b[2]));
  const n = Math.max(...boxes.map((b) => b[3]));
  map.fitBounds([[w, s], [e, n]], { padding: 40, maxZoom: 14 });
}

// A style switch drops runtime layers; the host has re-added them from their
// specs by the time this runs, so their paint and visibility go back on.
export function setupGpkg(c) {
  ctx = c;
  map = ctx.map;
  ctx.onMap("style.load", () => {
    for (const pkg of packages) {
      for (const layer of pkg.layers) {
        applyGpkgStyle(pkg, layer);
        syncVisibility(pkg, layer);
      }
    }
  });
}
