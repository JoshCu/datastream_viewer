// ====================================================================
// The DEM service, main-thread side: which raster-dem source the DEM worker
// reads, and the view as a box to build over.
//
// A user of the service (the flow field, the flood map) starts its own
// worker with newDemWorker() (worker.js) and posts `task` messages naming
// its task module (see the protocol at the top of dem.worker.js); terrain
// edits (terrain.js) go with each request as deltasFor() its box, and the
// basemap's buildings (buildings.js) as buildingsFor() it.
// ====================================================================
import { map } from "../state.js";
import { DEM_SOURCE, DEM_MAX_ZOOM } from "../config.js";
import { demTemplate } from "./terrain.js";
// maplibregl is a global provided by the CDN <script> in index.html.

// Field extent past the visible ground, as a fraction of its size per side.
const MARGIN = 0.15;
// With pitch, ground further than this many screen-sizes from the centre is
// left out of the field.
const FAR_SCREENS = 1.5;
// Screen points unprojected to find the visible ground.
const PROBE_GRID = 12;

// The DEM source's tiles: { url, encoding, tileSize, maxzoom }, or null
// until its TileJSON has loaded. `url` is the source's own template even
// once the map draws edited tiles.
export function demSource() {
  const src = map.getSource(DEM_SOURCE);
  if (!src?.tiles?.length) return null;
  return {
    url: demTemplate(DEM_SOURCE) ?? src.tiles[0],
    encoding: src.encoding ?? "mapbox",
    tileSize: src.tileSize ?? 512,
    maxzoom: Math.min(src.maxzoom ?? DEM_MAX_ZOOM, DEM_MAX_ZOOM),
  };
}

// The visible ground as boxes in Mercator [0, 1] units, clipped FAR_SCREENS
// from the centre when the camera is pitched: { inner } is what's on
// screen, { outer } that plus the MARGIN a new field is built with, so a
// small move stays inside the field it already has.
export function visibleBox() {
  const canvas = map.getCanvas();
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  const merc = (x, y) => {
    const ll = map.unproject([x, y]);
    return ll && maplibregl.MercatorCoordinate.fromLngLat(ll);
  };
  const c = merc(W / 2, H / 2);
  const c2 = merc(W / 2 + 100, H / 2);
  const perPx = Math.hypot(c2.x - c.x, c2.y - c.y) / 100;
  const reach = perPx * Math.max(W, H) * FAR_SCREENS;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i <= PROBE_GRID; i++) {
    for (let j = 0; j <= PROBE_GRID; j++) {
      const m = merc((i / PROBE_GRID) * W, (j / PROBE_GRID) * H);
      if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
      let { x, y } = m;
      const d = Math.hypot(x - c.x, y - c.y);
      if (d > reach) {
        x = c.x + ((x - c.x) * reach) / d;
        y = c.y + ((y - c.y) * reach) / d;
      }
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  if (!(x1 > x0 && y1 > y0)) return null;
  const mx = (x1 - x0) * MARGIN;
  const my = (y1 - y0) * MARGIN;
  return {
    inner: { x0, x1, y0: Math.max(0, y0), y1: Math.min(1, y1) },
    outer: {
      x0: x0 - mx,
      x1: x1 + mx,
      y0: Math.max(0, y0 - my),
      y1: Math.min(1, y1 + my),
    },
  };
}

// `box` in global pixels at zoom z: { z, x0, y0, w, h }.
export function boxAt(box, z, tileSize) {
  const world = tileSize * 2 ** z;
  const x0 = Math.floor(box.x0 * world);
  const y0 = Math.floor(box.y0 * world);
  return { z, x0, y0, w: Math.ceil(box.x1 * world) - x0, h: Math.ceil(box.y1 * world) - y0 };
}
