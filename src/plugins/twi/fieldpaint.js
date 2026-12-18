// ====================================================================
// The view field drawn: one canvas the field's size, a runtime canvas
// source over the field's corners and a raster layer at `under-rivers`.
// Recoloured on the main thread (no recompute) when the bins, method or
// colours change.
//
// - Per cell: one set of breaks over the field's values (breaksFrom, on a
//   sorted sample), the same for every cell.
// - Zones: each cell binned within its own catchment. Quantile: by its
//   mid-rank among the catchment's cells (floor(pct · N)), so every
//   catchment has N zones of equal area, driest to wettest. Equal interval:
//   N equal steps over the catchment's own 1st–99th percentile. Fixed: the
//   same breaks everywhere, by value. Catchment edges are drawn on top.
// ====================================================================
import { map } from "../../state.js";
import { twiState } from "./state.js";
import { TWI_FIELD_LAYER, TWI_FIELD_SOURCE, TWI_EDGE_RGBA } from "./constants.js";
import { binRgb, breaksFrom, binOf } from "./bins.js";

const canvas = document.createElement("canvas");
canvas.width = canvas.height = 1;
const sourceSpec = {
  type: "canvas",
  canvas,
  animate: false,
  // Replaced by the field's corners; anything degenerate trips MapLibre.
  coordinates: [[-1, 1], [1, 1], [1, -1], [-1, -1]],
};
const layerSpec = {
  id: TWI_FIELD_LAYER,
  type: "raster",
  source: TWI_FIELD_SOURCE,
  layout: { visibility: "none" },
  paint: { "raster-fade-duration": 0, "raster-resampling": "nearest", "raster-opacity": 0.75 },
};

function setProp(kind, prop, value) {
  layerSpec[kind][prop] = value;
  if (!map.getLayer(TWI_FIELD_LAYER)) return;
  if (kind === "paint") map.setPaintProperty(TWI_FIELD_LAYER, prop, value);
  else map.setLayoutProperty(TWI_FIELD_LAYER, prop, value);
}

const lng = (x) => x * 360 - 180;
const lat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

function corners(f) {
  const world = f.tileSize * 2 ** f.z;
  const w0 = f.x0 / world, w1 = (f.x0 + f.w) / world;
  const n = lat(f.y0 / world), s = lat((f.y0 + f.h) / world);
  return [[lng(w0), n], [lng(w1), n], [lng(w1), s], [lng(w0), s]];
}

// The per-cell (and fixed-range) breaks for the field.
function fieldBreaks(f) {
  return breaksFrom(f.sample, twiState);
}

// Colour the field into the canvas and hand it to the source.
export function drawTwiField() {
  const f = twiState.field;
  if (!f) {
    setProp("layout", "visibility", "none");
    return;
  }
  const { w, h, twi, label, pct, lo, hi } = f;
  const n = twiState.bins;
  const lut = new Uint32Array(n);
  const rgb = binRgb(n, twiState.colormap, twiState.reverse);
  const pack = ([r, g, b], a = 255) => (a << 24) | (b << 16) | (g << 8) | r; // little-endian RGBA
  for (let k = 0; k < n; k++) lut[k] = pack(rgb[k]) >>> 0;
  const edge = pack(TWI_EDGE_RGBA, TWI_EDGE_RGBA[3]) >>> 0;
  const breaks = fieldBreaks(f);
  twiState.fieldBreaks = breaks;
  const zones = f.zones && label;
  const method = twiState.method;
  const outline = zones && twiState.outline;

  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx2d = canvas.getContext("2d");
  const image = ctx2d.createImageData(w, h);
  const px = new Uint32Array(image.data.buffer);
  for (let i = 0; i < px.length; i++) {
    const v = twi[i];
    if (v !== v) continue;
    let bin;
    if (!zones || method === "fixed") {
      if (zones && !(label[i] > 0)) continue;
      bin = binOf(v, breaks);
    } else {
      const L = label[i];
      if (!(L > 0)) continue;
      if (method === "quantile") {
        bin = Math.floor(pct[i] * n);
      } else {
        const a = lo[L - 1], b = hi[L - 1];
        bin = b > a ? Math.floor(((v - a) / (b - a)) * n) : Math.floor(n / 2);
      }
      bin = bin < 0 ? 0 : bin >= n ? n - 1 : bin;
    }
    px[i] = lut[bin];
  }
  if (outline) {
    // A cell whose right or lower neighbour is in another catchment.
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const L = label[i];
        if ((x + 1 < w && label[i + 1] !== L) || (y + 1 < h && label[i + w] !== L)) {
          if (L > 0 || (x + 1 < w && label[i + 1] > 0) || (y + 1 < h && label[i + w] > 0)) px[i] = edge;
        }
      }
    }
  }
  ctx2d.putImageData(image, 0, 0);
  sourceSpec.coordinates = corners(f);
  const src = map.getSource(TWI_FIELD_SOURCE);
  if (src) {
    src.setCoordinates(sourceSpec.coordinates);
    // A non-animated canvas source uploads its texture in prepare(), which
    // pause() runs once.
    src.play();
    src.pause();
  }
  setProp("layout", "visibility", twiState.active ? "visible" : "none");
  map.triggerRepaint();
}

// The field's cell under a point: { v, pct, id, bin, n } or null.
export function twiFieldAt(lngLat) {
  const f = twiState.field;
  if (!f) return null;
  const world = f.tileSize * 2 ** f.z;
  const x = Math.floor(((lngLat.lng + 180) / 360) * world) - f.x0;
  const s = Math.sin((lngLat.lat * Math.PI) / 180);
  const y = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * world) - f.y0;
  if (x < 0 || y < 0 || x >= f.w || y >= f.h) return null;
  const i = y * f.w + x;
  const v = f.twi[i];
  if (v !== v) return null;
  const L = f.label?.[i] ?? 0;
  return { v, pct: f.pct?.[i], id: L > 0 ? f.ids[L - 1] : null, lo: L > 0 ? f.lo[L - 1] : NaN, hi: L > 0 ? f.hi[L - 1] : NaN };
}

// The bin a cell from twiFieldAt is drawn in, as drawTwiField picks it.
export function twiFieldBin(hit) {
  const n = twiState.bins;
  const f = twiState.field;
  if (!f?.zones || twiState.method === "fixed") return binOf(hit.v, twiState.fieldBreaks);
  if (hit.id == null) return null;
  let bin;
  if (twiState.method === "quantile") bin = Math.floor(hit.pct * n);
  else bin = hit.hi > hit.lo ? Math.floor(((hit.v - hit.lo) / (hit.hi - hit.lo)) * n) : Math.floor(n / 2);
  return bin < 0 ? 0 : bin >= n ? n - 1 : bin;
}

// The share of the field's cells in each bin (per-cell display).
export function fieldBinShares() {
  const f = twiState.field;
  if (!f) return [];
  const breaks = twiState.fieldBreaks;
  const counts = new Array(breaks.length + 1).fill(0);
  for (const v of f.sample) counts[binOf(v, breaks)]++;
  return counts.map((c) => c / Math.max(1, f.sample.length));
}

export function setTwiFieldOpacity(v) {
  setProp("paint", "raster-opacity", v);
}

export function setTwiFieldVisible(on) {
  setProp("layout", "visibility", on && twiState.field ? "visible" : "none");
}

export function setupTwiFieldPaint(ctx) {
  ctx.layers.addSource(TWI_FIELD_SOURCE, sourceSpec);
  ctx.layers.add(layerSpec, "under-rivers");
}

// The style was replaced: the host re-added the source from its spec (with
// the last coordinates); upload the canvas again.
export function twiFieldStyleLoaded() {
  if (twiState.field) drawTwiField();
}
