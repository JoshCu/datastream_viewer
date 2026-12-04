// ====================================================================
// Terrain brushes (the erosion panel): raise or lower the ground under a
// disc, or rain flow particles into it, while the left button (or one
// finger) is held. erosionState.tool picks which; "none" gives drags back
// to the map. While a tool is on the brush holds the map's left button
// (ctx.clicks.capture, touch included), so a stroke neither pans nor clicks
// what's under it; the wheel, pinch and right-drag still work.
//
// Raise and lower add a smooth bump (erosionState.strength metres a second
// at the centre, 0 at the rim) to the terrain edits (dem/terrain.js) at
// the flow field's zoom, or a coarser one for a brush too big for it. The
// map's tiles refresh as it goes; the field is rerouted when the stroke
// ends. Rain sets erosionState.rain, which the particles spawn into.
// ====================================================================
import { map } from "../../state.js";
import { addTerrainDelta } from "../../dem/terrain.js";
import { demSource } from "../../dem/source.js";
// maplibregl is a global provided by the CDN <script> in index.html.

const SOURCE = "erosion-brush";
const COLORS = { raise: "#d9a441", lower: "#4f8cff", rain: "#00d4ff" };
const EMPTY = { type: "FeatureCollection", features: [] };
const OUTLINE_POINTS = 48;
// Largest brush radius in DEM pixels; a bigger one edits a zoom up.
const MAX_RADIUS_PX = 192;
// Longest frame a stroke counts, s (a stall isn't a huge dab).
const MAX_FRAME_S = 0.1;

let flow = null; // the flow plugin's service
let ctx = null;
let cursor = null; // pointer, map-relative
let painting = false;
let raf = null;
let lastT = 0;
let edited = false; // this stroke changed the terrain
let release = null; // the click capture's, while a tool is on

const ero = () => flow.erosionState;
const on = () => ero().active && ero().tool !== "none";

// The brush disc under `point`: { x, y, r } in Mercator, or null off the
// ground. Its diameter is erosionState.size css px across the screen there.
function footprint(point) {
  const ll = map.unproject(point);
  if (!ll || Math.abs(ll.lat) > 85) return null;
  const c = maplibregl.MercatorCoordinate.fromLngLat(ll);
  const e = maplibregl.MercatorCoordinate.fromLngLat(map.unproject([point.x + ero().size / 2, point.y]));
  const r = Math.hypot(e.x - c.x, e.y - c.y);
  return Number.isFinite(r) && r > 0 ? { x: c.x, y: c.y, r } : null;
}

function show() {
  const src = map.getSource(SOURCE);
  if (!src) return;
  const fp = cursor && on() ? footprint(cursor) : null;
  if (!fp) {
    src.setData(EMPTY);
    return;
  }
  const color = COLORS[ero().tool];
  map.setPaintProperty(`${SOURCE}-fill`, "fill-color", color);
  map.setPaintProperty(`${SOURCE}-fill`, "fill-opacity", painting ? 0.25 : 0.08);
  map.setPaintProperty(`${SOURCE}-line`, "line-color", color);
  const rim = [];
  for (let k = 0; k <= OUTLINE_POINTS; k++) {
    const t = (2 * Math.PI * k) / OUTLINE_POINTS;
    const ll = new maplibregl.MercatorCoordinate(fp.x + fp.r * Math.cos(t), fp.y + fp.r * Math.sin(t)).toLngLat();
    rim.push([ll.lng, ll.lat]);
  }
  src.setData({ type: "Polygon", coordinates: [rim] });
}

// `seconds` of raising or lowering at `fp`.
function editAt(fp, seconds) {
  const dem = demSource();
  if (!dem) return;
  const T = dem.tileSize;
  let z = flow.state.field?.z ?? flow.fieldZoom(dem);
  while (z > 0 && fp.r * T * 2 ** z > MAX_RADIUS_PX) z--;
  const scale = T * 2 ** z;
  const cx = fp.x * scale, cy = fp.y * scale, rp = fp.r * scale;
  if (rp < 0.5) return;
  const x0 = Math.floor(cx - rp), y0 = Math.floor(cy - rp);
  const w = Math.ceil(cx + rp) - x0, h = Math.ceil(cy + rp) - y0;
  const grid = new Float32Array(w * h);
  const amt = (ero().tool === "raise" ? 1 : -1) * ero().strength * seconds;
  for (let Y = 0; Y < h; Y++) {
    for (let X = 0; X < w; X++) {
      const d2 = ((x0 + X + 0.5 - cx) ** 2 + (y0 + Y + 0.5 - cy) ** 2) / (rp * rp);
      if (d2 < 1) grid[Y * w + X] = amt * (1 - d2) ** 2;
    }
  }
  if (addTerrainDelta(z, T, x0, y0, w, h, grid)) edited = true;
}

function paintFrame(t) {
  raf = requestAnimationFrame(paintFrame);
  const seconds = lastT ? Math.min(MAX_FRAME_S, (t - lastT) / 1000) : 1 / 60;
  lastT = t;
  const fp = cursor && footprint(cursor);
  if (ero().tool === "rain") ero().rain = fp;
  else if (fp) editAt(fp, seconds);
}

function stopPainting() {
  if (raf != null) cancelAnimationFrame(raf);
  raf = null;
  painting = false;
  ero().rain = null;
  if (edited) {
    edited = false;
    flow.rebuildField();
  }
}

// Take or give back the map's left button as the brush turns on or off.
export function syncBrush() {
  stopPainting();
  if (on() && !release) {
    release = ctx.clicks.capture({
      touch: true,
      cursor: "crosshair",
      down(p) {
        cursor = p;
        painting = true;
        lastT = 0;
        show();
        raf = requestAnimationFrame(paintFrame);
      },
      move(p) {
        cursor = p;
        show();
      },
      up() {
        stopPainting();
        show();
      },
    });
    map.doubleClickZoom.disable();
  } else if (!on() && release) {
    release();
    release = null;
    map.doubleClickZoom.enable();
  }
  map.getContainer().classList.toggle("erosion-brush-on", on());
  show();
}

// Pick a tool ("none" | "raise" | "lower" | "rain").
export function setBrushTool(tool) {
  ero().tool = tool;
  syncBrush();
}

export function setupBrush(c, flowService) {
  ctx = c;
  flow = flowService;
  ctx.layers.addSource(SOURCE, { type: "geojson", data: EMPTY });
  ctx.layers.add({ id: `${SOURCE}-fill`, type: "fill", source: SOURCE, paint: { "fill-opacity": 0.08 } });
  ctx.layers.add({ id: `${SOURCE}-line`, type: "line", source: SOURCE, paint: { "line-width": 2 } });
  ctx.on(map.getCanvasContainer(), "mouseleave", () => {
    if (painting) return; // the capture still has the drag
    cursor = null;
    show();
  });
  // The camera moving under a still cursor moves the disc.
  ctx.onMap("move", () => on() && show());
}

// Turned off: the tool goes (giving the map its clicks back) with its disc;
// the host removes the layers.
export function teardownBrush() {
  if (!flow) return;
  stopPainting();
  ero().tool = "none";
  release?.();
  release = null;
  map.doubleClickZoom.enable();
  map.getContainer().classList.remove("erosion-brush-on");
}
