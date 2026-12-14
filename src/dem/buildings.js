// ====================================================================
// Buildings in the terrain, main-thread side: the core switch ("Buildings
// in the terrain", a Base map entry in map/interactions.js), and the
// footprints read from the basemap's vector tiles, packed for the DEM
// worker (`buildings`, see footprints.js).
//
// While the switch is on, the buildings are burned into the DEM itself:
// the map's served DEM tiles (terrain.js's `flowdem://` protocol, so the 3D
// terrain and the hillshade, and the flood's flat water level drawn on the
// hillshade's DEM) and every DEM task's mosaic (flow's field, flood's HAND)
// get the same footprints rasterized the same way (footprints.js) on top of
// the ground and its terrain edits. Everything then sees one surface. The
// basemap's own 3D buildings are hidden meanwhile, or they'd stand on
// themselves at twice their height. Off, the DEM is bare ground and the
// basemap's buildings are back.
//
// Building heights are never a terrain edit: they're added per tile or
// mosaic as it's built, never written to the deltas, and erosion commits
// nothing under a building.
//
// The basemap (OpenFreeMap's liberty) has its buildings in the
// `openmaptiles` source's `building` layer, with `render_height` and
// `render_min_height` in metres, from z13 (one tile zoom, 14, past that).
// Whatever basemap is up, its building layer is found by its source-layer,
// so a style without one simply has no buildings.
//
// Only what's loaded is read (querySourceFeatures), so a box reaching past
// the view has no buildings out there, and the map has to be at z13+ for
// any; terrain.js re-serves DEM tiles as building tiles land. Parts held
// off the ground (render_min_height > 0) are left out: they don't stop
// water. A building split across tiles comes as a piece per tile,
// overlapping in the tiles' buffers; rasterizing unions them, so the
// pieces aren't merged.
// ====================================================================
import { map } from "../state.js";

// Cells coarser than this (m) get no buildings: a house would be a cell or
// none, and a wall of single cells would only add noise. A box's (or a
// tile's) cell size is taken at its middle row.
export const BUILDING_MAX_CELL_M = 10;
// Height (m) for a building the tiles give none (or less).
const MIN_HEIGHT_M = 3;
const BUILDING_SOURCE_LAYER = "building";
const EARTH_CIRCUMFERENCE_M = 40075016.686;

// ---- The switch ----------------------------------------------------------

let inTerrain = false;
const listeners = new Set();
// The basemap's 3D building layers hidden here: id -> the visibility they
// had, put back when the switch goes off. Per style.
const hiddenBasemap = new Map();

// Are the buildings burned into the DEM?
export const buildingsInTerrain = () => inTerrain;

// fn(on) when the switch changes. Returns the unsubscribe.
export function onBuildingsInTerrain(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// The layers menu's entry (map/interactions.js).
export function setBuildingsInTerrain(on) {
  on = !!on;
  if (on === inTerrain) return;
  inTerrain = on;
  applyBasemapBuildings();
  for (const fn of listeners) fn(on);
}

// Hide the basemap's 3D buildings while ours are in the terrain, else put
// them back as they were.
function applyBasemapBuildings() {
  if (!map?.style?._loaded) return;
  for (const id of map.getLayersOrder()) {
    const l = map.getLayer(id);
    if (l?.type !== "fill-extrusion" || l.sourceLayer !== BUILDING_SOURCE_LAYER) continue;
    if (inTerrain) {
      if (!hiddenBasemap.has(id)) hiddenBasemap.set(id, map.getLayoutProperty(id, "visibility") ?? "visible");
      map.setLayoutProperty(id, "visibility", "none");
    } else if (hiddenBasemap.has(id)) {
      map.setLayoutProperty(id, "visibility", hiddenBasemap.get(id));
      hiddenBasemap.delete(id);
    }
  }
}

// Once, from terrain.js's setup: a new style brings its own buildings back.
export function setupBasemapBuildings() {
  map.on("style.load", () => {
    hiddenBasemap.clear();
    applyBasemapBuildings();
  });
}

// ---- Footprints ------------------------------------------------------------

// The basemap's buildings: { source, sourceLayer, minzoom } (its 3D
// layer's, else any layer drawing them), or null if the style has none.
// `minzoom` is the lowest of the layers drawing them: the source's tiles
// below it (roads, water, … in a shared vector source) carry none.
export function buildingSource() {
  if (!map?.style?._loaded) return null;
  let found = null;
  let minzoom = Infinity;
  for (const id of map.getLayersOrder()) {
    const l = map.getLayer(id);
    if (l?.sourceLayer !== BUILDING_SOURCE_LAYER) continue;
    minzoom = Math.min(minzoom, l.minzoom ?? 0);
    if (found?.extrusion) continue;
    found = { source: l.source, sourceLayer: l.sourceLayer, extrusion: l.type === "fill-extrusion" };
  }
  if (!found || !map.getSource(found.source)) return null;
  return { source: found.source, sourceLayer: found.sourceLayer, minzoom };
}

// Every ground-level building polygon in the loaded tiles:
// [{ id, height, rings: [[lng, lat], …][], bbox: [w, s, e, n] }], `rings`
// the outline then its holes, `bbox` the outline's. A MultiPolygon is one
// entry per polygon, with the same id.
export function queryBuildings() {
  const src = buildingSource();
  if (!src) return [];
  const seen = new Set();
  const out = [];
  for (const f of map.querySourceFeatures(src.source, { sourceLayer: src.sourceLayer })) {
    const p = f.properties;
    if ((+p.render_min_height || 0) > 0) continue;
    const height = Math.max(MIN_HEIGHT_M, +p.render_height || 0);
    const g = f.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    for (const rings of polys) {
      const outline = rings[0];
      if (!outline || outline.length < 4) continue;
      // The same piece from overlapping tiles (a tile and its parent while
      // one replaces the other) comes twice.
      const key = `${f.id}:${outline.length}:${outline[0][0]}:${outline[0][1]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
      for (const [lng, lat] of outline) {
        if (lng < w) w = lng;
        if (lng > e) e = lng;
        if (lat < s) s = lat;
        if (lat > n) n = lat;
      }
      out.push({ id: f.id, height, rings, bbox: [w, s, e, n] });
    }
  }
  return out;
}

const latOfY = (y, world) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / world))) * 180) / Math.PI;

// Metres per cell at the middle of box { z, y0, h } (tileSize px tiles).
function cellMetres(z, y0, h, tileSize) {
  const world = tileSize * 2 ** z;
  const lat = (latOfY(y0 + h / 2, world) * Math.PI) / 180;
  return (EARTH_CIRCUMFERENCE_M * Math.cos(lat)) / world;
}

// Are the cells of box { z, y0, h } fine enough for buildings?
export function buildingsResolve(box, tileSize) {
  return cellMetres(box.z, box.y0, box.h, tileSize) <= BUILDING_MAX_CELL_M;
}

// Would a task or tile over `box` get buildings now (the switch on, its
// cells fine enough)?
export function buildingsWanted(box, tileSize) {
  return inTerrain && buildingsResolve(box, tileSize);
}

// `list` (queryBuildings()) packed for box { z, x0, y0, w, h } in global
// pixels of tileSize px tiles, leaving out what's off it: { buildings,
// kept }, where `buildings` is the request's field (footprints.js: x, y in
// cells of the box, cell centres at +0.5, the same for a served tile and a
// mosaic) and `kept[p]` is polygon p's entry in `list`; or null if none is
// on the box.
export function packBuildings(list, box, tileSize) {
  const { z, x0, y0, w, h } = box;
  const world = tileSize * 2 ** z;
  // The box in degrees, to skip most buildings before projecting them.
  const west = (x0 / world) * 360 - 180;
  const east = ((x0 + w) / world) * 360 - 180;
  const north = latOfY(y0, world);
  const south = latOfY(y0 + h, world);
  const polys = [0];
  const rings = [0];
  const xy = [];
  const height = [];
  const kept = [];
  for (const b of list) {
    const [bw, bs, be, bn] = b.bbox;
    if (be < west || bw > east || bn < south || bs > north) continue;
    for (const ring of b.rings) {
      for (const [lng, lat] of ring) {
        const s = Math.sin((lat * Math.PI) / 180);
        xy.push(((lng + 180) / 360) * world - x0, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * world - y0);
      }
      rings.push(xy.length / 2);
    }
    polys.push(rings.length - 1);
    height.push(b.height);
    kept.push(b);
  }
  if (!kept.length) return null;
  return {
    buildings: {
      polys: Int32Array.from(polys),
      rings: Int32Array.from(rings),
      xy: Float32Array.from(xy),
      height: Float32Array.from(height),
    },
    kept,
  };
}

// The buildings for a DEM task over `box`, or null (the switch off, the
// cells too coarse, or none in the loaded tiles).
export function buildingsFor(box, tileSize) {
  if (!buildingsWanted(box, tileSize)) return null;
  return packBuildings(queryBuildings(), box, tileSize);
}

// The buffers to transfer with a request carrying `buildings`.
export function buildingTransfers(buildings) {
  if (!buildings) return [];
  return [buildings.polys.buffer, buildings.rings.buffer, buildings.xy.buffer, buildings.height.buffer];
}

// Resolves once the building tiles in view have loaded, or after
// `timeoutMs`, whichever is first (the map may never idle while particles
// run, so this polls rather than waiting for "idle").
export function buildingTilesReady(timeoutMs = 4000) {
  const src = buildingSource();
  if (!src) return Promise.resolve();
  const t0 = performance.now();
  return new Promise((resolve) => {
    const poll = () => {
      if (!map.getSource(src.source) || map.isSourceLoaded(src.source) || performance.now() - t0 > timeoutMs) {
        resolve();
      } else {
        setTimeout(poll, 100);
      }
    };
    poll();
  });
}
