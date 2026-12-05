// ====================================================================
// Water against the basemap's buildings: each flooded building gets a
// translucent, water-coloured fill-extrusion from the ground up to the
// water's surface, so the flood shows on the buildings in 3D rather than
// being draped on the ground under (and through) them.
//
// Both flood modes feed it: the run's flood map (fim.js: the deepest water
// in the ground cells round each building, from HAND and the reach stages)
// and the flat water level (plugin.js: the level less the ground under the
// building). Each gives a list of buildings (dem/buildings.js's entries) and
// a depth per building.
//
// One GeoJSON source (BUILDING_WATER_SOURCE) holds only the flooded
// buildings' footprints, feature id = the building's index + 1, so a
// timestep only rewrites the data when the set of flooded buildings
// changes; the depth is feature-state (`water`), read by the layer's
// height. A footprint is its outline pushed out BUILDING_WATER_INFLATE_M
// (holes left out, so a courtyard fills too), so the water's walls stand
// just outside the building's and don't z-fight them.
// ====================================================================
import { map } from "../../state.js";
import {
  BUILDING_WATER_SOURCE,
  BUILDING_WATER_LAYER,
  BUILDING_WATER_COLOR,
  BUILDING_WATER_OPACITY,
  BUILDING_WATER_INFLATE_M,
  BUILDING_WATER_MIN_M,
} from "./constants.js";

const emptyData = () => ({ type: "FeatureCollection", features: [] });
// The host re-adds these from the specs after a style switch, so the spec
// keeps the data last set.
const sourceSpec = { type: "geojson", data: emptyData() };
const layerSpec = {
  id: BUILDING_WATER_LAYER,
  type: "fill-extrusion",
  source: BUILDING_WATER_SOURCE,
  layout: { visibility: "none" },
  paint: {
    "fill-extrusion-color": BUILDING_WATER_COLOR,
    "fill-extrusion-opacity": BUILDING_WATER_OPACITY,
    "fill-extrusion-height": ["coalesce", ["feature-state", "water"], 0],
    "fill-extrusion-base": 0,
  },
};

let shownList = null; // the building list the source's data is from
let shownWet = []; // the indices in it that are in the data, ascending
let depths = null; // the depths last set as feature-state, by index

const M_PER_DEG_LAT = 110540;
const M_PER_DEG_LNG = 111320;

// Ring `ring` ([lng, lat], closed) pushed out `d` metres: each vertex moves
// along its corner's miter (capped at 3d on sharp corners), on whichever
// side is the outside for the ring's winding.
function inflate(ring, d) {
  const pts = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring;
  const n = pts.length;
  if (n < 3) return ring;
  const [lng0, lat0] = pts[0];
  const kx = M_PER_DEG_LNG * Math.cos((lat0 * Math.PI) / 180);
  const xy = pts.map(([lng, lat]) => [(lng - lng0) * kx, (lat - lat0) * M_PER_DEG_LAT]);
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = xy[i];
    const [bx, by] = xy[(i + 1) % n];
    area += ax * by - bx * ay;
  }
  const side = area > 0 ? 1 : -1; // counter-clockwise (y north): the outside is to the right
  // Each edge's outward unit normal.
  const normals = [];
  for (let i = 0; i < n; i++) {
    const [ax, ay] = xy[i];
    const [bx, by] = xy[(i + 1) % n];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    normals.push([(side * (by - ay)) / len, (side * -(bx - ax)) / len]);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const [px, py] = normals[(i + n - 1) % n];
    const [nx, ny] = normals[i];
    const denom = 1 + px * nx + py * ny;
    let mx = denom > 1e-6 ? (px + nx) / denom : 0;
    let my = denom > 1e-6 ? (py + ny) / denom : 0;
    const len = Math.hypot(mx, my);
    if (len > 3) {
      mx = (mx * 3) / len;
      my = (my * 3) / len;
    }
    const [x, y] = xy[i];
    out.push([lng0 + (x + mx * d) / kx, lat0 + (y + my * d) / M_PER_DEG_LAT]);
  }
  out.push(out[0]);
  return out;
}

function footprint(b) {
  b.waterRing ??= inflate(b.rings[0], BUILDING_WATER_INFLATE_M);
  return { type: "Polygon", coordinates: [b.waterRing] };
}

function setVisible(on) {
  const v = on ? "visible" : "none";
  layerSpec.layout.visibility = v;
  if (map.getLayer(BUILDING_WATER_LAYER)) map.setLayoutProperty(BUILDING_WATER_LAYER, "visibility", v);
}

function setData(data) {
  sourceSpec.data = data;
  map.getSource(BUILDING_WATER_SOURCE)?.setData(data);
}

function setDepth(i, m) {
  if (map.getSource(BUILDING_WATER_SOURCE)) map.setFeatureState({ source: BUILDING_WATER_SOURCE, id: i + 1 }, { water: m });
}

function sameIndices(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Show the water against `buildings` (dem/buildings.js entries; null
// clears), `water[i]` metres deep against building i (NaN, or under
// BUILDING_WATER_MIN_M: dry). Pass a new `water` array each time: the last
// one is kept to see which depths changed.
export function showBuildingWater(buildings, water) {
  if (!buildings || !water) {
    clearBuildingWater();
    return;
  }
  const wet = [];
  for (let i = 0; i < water.length; i++) if (water[i] > BUILDING_WATER_MIN_M) wet.push(i);
  if (buildings !== shownList || !sameIndices(wet, shownWet)) {
    setData({
      type: "FeatureCollection",
      features: wet.map((i) => ({ type: "Feature", id: i + 1, properties: {}, geometry: footprint(buildings[i]) })),
    });
    // The ids may now be other buildings': set every depth.
    if (buildings !== shownList) depths = null;
    shownList = buildings;
    shownWet = wet;
  }
  for (const i of wet) {
    if (!depths || !(Math.abs(depths[i] - water[i]) < 0.01)) setDepth(i, water[i]);
  }
  depths = water;
  setVisible(wet.length > 0);
}

export function clearBuildingWater() {
  if (shownWet.length) setData(emptyData());
  shownList = null;
  shownWet = [];
  depths = null;
  setVisible(false);
}

// Called once from the plugin's setup.
export function setupBuildingWater(ctx) {
  ctx.layers.addSource(BUILDING_WATER_SOURCE, sourceSpec);
  // With the flood layers; it's 3D, so it's drawn against the buildings by
  // depth whatever its place in the style.
  ctx.layers.add(layerSpec, "dem");
  // A style switch re-adds the source from its spec (the host's
  // style.load listener runs first); its feature-state went with the old one.
  ctx.onMap("style.load", () => {
    if (!depths) return;
    for (const i of shownWet) setDepth(i, depths[i]);
  });
  ctx.onOff(() => {
    shownList = null;
    shownWet = [];
    depths = null;
    sourceSpec.data = emptyData();
    layerSpec.layout.visibility = "none";
  });
}
