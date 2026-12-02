// ====================================================================
// Render an area of the map at a chosen zoom to a PNG, with optional map
// furniture (title, frame with lon/lat labels, grid, north arrow, scale bar,
// legend).
//
// The live map does the drawing, so everything on it comes along: the run's
// feature-state colours, forcings, uploads. For the duration it's resized to
// the output's pixel size (pixel ratio 1, north up, flat), left to go idle so
// every tile and on-screen state is in, read in the frame it renders, and put
// back. deck.gl overlays (particles, radar) draw on their own canvas and
// aren't included.
// ====================================================================
import { map } from "../state.js";

const TILE = 512; // MapLibre's world is 512 × 2^zoom px
const IDLE_TIMEOUT_MS = 90_000; // a running animation keeps the map from idling
const FONT = '"IBM Plex Mono", monospace';

const merc = (lng, lat) => maplibregl.MercatorCoordinate.fromLngLat([lng, lat]);

// Output size in px of `bounds` ([w, s, e, n]) at `zoom`.
export function exportSize([w, s, e, n], zoom) {
  const world = TILE * 2 ** zoom;
  const a = merc(w, n);
  const b = merc(e, s);
  return { width: Math.round((b.x - a.x) * world), height: Math.round((b.y - a.y) * world) };
}

// The largest side WebGL will render here.
let maxSide = null;
export function maxExportSide() {
  if (maxSide === null) {
    const gl = document.createElement("canvas").getContext("webgl2");
    maxSide = gl ? Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_VIEWPORT_DIMS)[0]) : 4096;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return maxSide;
}

function waitIdle() {
  return new Promise((resolve) => {
    const timer = setTimeout(done, IDLE_TIMEOUT_MS);
    function done() {
      clearTimeout(timer);
      map.off("idle", done);
      resolve();
    }
    map.on("idle", done);
    map.triggerRepaint();
  });
}

// Copy the next rendered frame, before the drawing buffer is cleared.
function grabFrame(width, height) {
  return new Promise((resolve) => {
    map.once("render", () => {
      const out = document.createElement("canvas");
      out.width = width;
      out.height = height;
      out.getContext("2d").drawImage(map.getCanvas(), 0, 0, width, height);
      resolve(out);
    });
    map.triggerRepaint();
  });
}

// The map image of `bounds` at `zoom`: a canvas of exportSize().
export async function renderMapImage(bounds, zoom) {
  const { width, height } = exportSize(bounds, zoom);
  const container = map.getContainer();
  const saved = {
    css: container.style.cssText,
    ratio: map.getPixelRatio(),
    camera: { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() },
  };
  const [w, s, e, n] = bounds;
  const a = merc(w, n);
  const b = merc(e, s);
  const center = new maplibregl.MercatorCoordinate((a.x + b.x) / 2, (a.y + b.y) / 2).toLngLat();
  try {
    Object.assign(container.style, {
      position: "fixed",
      left: "0",
      top: "0",
      width: `${width}px`,
      height: `${height}px`,
    });
    map.setPixelRatio(1);
    map.resize();
    map.jumpTo({ center, zoom, bearing: 0, pitch: 0 });
    await waitIdle();
    return await grabFrame(width, height);
  } finally {
    container.style.cssText = saved.css;
    map.setPixelRatio(saved.ratio);
    map.resize();
    map.jumpTo(saved.camera);
  }
}

// ---- Furniture ---------------------------------------------------------

const GRID_STEPS = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30];

function gridStep(span) {
  return GRID_STEPS.find((s) => span / s <= 6) ?? 45;
}

function fmtDeg(v, pos, neg, step) {
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const a = Math.abs(v);
  return `${a.toFixed(digits)}°${v > 0 ? pos : v < 0 ? neg : ""}`;
}

// Gridline positions within the image: [{ px, label }].
function gridLines([w, s, e, n], width, height) {
  const step = gridStep(Math.max(e - w, n - s));
  const ax = merc(w, n);
  const bx = merc(e, s);
  const lons = [];
  for (let lon = Math.ceil(w / step) * step; lon <= e; lon += step) {
    lons.push({ px: ((merc(lon, 0).x - ax.x) / (bx.x - ax.x)) * width, label: fmtDeg(lon, "E", "W", step) });
  }
  const lats = [];
  for (let lat = Math.ceil(s / step) * step; lat <= n; lat += step) {
    lats.push({ px: ((merc(0, lat).y - ax.y) / (bx.y - ax.y)) * height, label: fmtDeg(lat, "N", "S", step) });
  }
  return { lons, lats };
}

function niceLength(m) {
  const p = 10 ** Math.floor(Math.log10(m));
  return [5, 2, 1].map((k) => k * p).find((v) => v <= m) ?? p;
}

function drawScaleBar(ctx, x, y, [w, s, e, n], zoom, maxPx) {
  const lat = (s + n) / 2;
  const metresPerPx = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (TILE * 2 ** zoom);
  const metres = niceLength(maxPx * metresPerPx);
  const px = metres / metresPerPx;
  const label = metres >= 1000 ? `${metres / 1000} km` : `${metres} m`;
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fillRect(x - 6, y - 22, px + 12, 30);
  ctx.fillStyle = "#111";
  ctx.fillRect(x, y, px / 2, 5);
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, px, 5);
  ctx.font = `11px ${FONT}`;
  ctx.textBaseline = "bottom";
  ctx.fillText("0", x, y - 3);
  ctx.textAlign = "right";
  ctx.fillText(label, x + px, y - 3);
  ctx.restore();
}

function drawNorthArrow(ctx, cx, cy) {
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.beginPath();
  ctx.arc(cx, cy + 4, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#111";
  ctx.beginPath();
  ctx.moveTo(cx, cy - 12);
  ctx.lineTo(cx + 8, cy + 12);
  ctx.lineTo(cx, cy + 6);
  ctx.lineTo(cx - 8, cy + 12);
  ctx.closePath();
  ctx.fill();
  ctx.font = `bold 11px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillText("N", cx, cy + 24);
  ctx.restore();
}

// legend: { title, min, max, colors }
function drawLegend(ctx, right, bottom, legend) {
  const w = 220;
  const h = 54;
  const x = right - w;
  const y = bottom - h;
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "#111";
  ctx.font = `11px ${FONT}`;
  ctx.textBaseline = "top";
  ctx.fillText(legend.title, x + 8, y + 6, w - 16);
  const grad = ctx.createLinearGradient(x + 8, 0, x + w - 8, 0);
  legend.colors.forEach((c, i) => grad.addColorStop(i / Math.max(1, legend.colors.length - 1), c));
  ctx.fillStyle = grad;
  ctx.fillRect(x + 8, y + 22, w - 16, 10);
  ctx.fillStyle = "#111";
  ctx.fillText(legend.min, x + 8, y + 36);
  ctx.textAlign = "right";
  ctx.fillText(legend.max, x + w - 8, y + 36);
  ctx.restore();
}

// Compose the final image: `image` from renderMapImage plus the options
// { title, frame, grid, north, scale, legend } (legend: see drawLegend).
export function composeExport(image, bounds, zoom, opts) {
  const { width, height } = image;
  const margin = opts.frame ? 64 : 0;
  const titleH = opts.title ? 36 : 0;
  const out = document.createElement("canvas");
  out.width = width + 2 * margin;
  out.height = height + 2 * margin + titleH;
  const ctx = out.getContext("2d");
  const mx = margin;
  const my = margin + titleH;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(image, mx, my);

  const { lons, lats } = gridLines(bounds, width, height);
  if (opts.grid) {
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    for (const { px } of lons) {
      ctx.moveTo(mx + Math.round(px) + 0.5, my);
      ctx.lineTo(mx + Math.round(px) + 0.5, my + height);
    }
    for (const { px } of lats) {
      ctx.moveTo(mx, my + Math.round(px) + 0.5);
      ctx.lineTo(mx + width, my + Math.round(px) + 0.5);
    }
    ctx.stroke();
    if (!opts.frame) {
      // No margin to label in: label the lines inside the map.
      ctx.setLineDash([]);
      ctx.font = `10px ${FONT}`;
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.textBaseline = "top";
      for (const { px, label } of lons) ctx.fillText(label, mx + px + 3, my + 3);
      ctx.textBaseline = "bottom";
      for (const { px, label } of lats) ctx.fillText(label, mx + 3, my + px - 2);
    }
    ctx.restore();
  }

  if (opts.frame) {
    ctx.save();
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(mx - 0.75, my - 0.75, width + 1.5, height + 1.5);
    ctx.fillStyle = "#111";
    ctx.font = `11px ${FONT}`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const { px, label } of lons) {
      const x = mx + px;
      ctx.moveTo(x, my - 6);
      ctx.lineTo(x, my);
      ctx.moveTo(x, my + height);
      ctx.lineTo(x, my + height + 6);
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(label, x, my - 8);
      ctx.textBaseline = "top";
      ctx.fillText(label, x, my + height + 8);
    }
    for (const { px, label } of lats) {
      const y = my + px;
      ctx.moveTo(mx - 6, y);
      ctx.lineTo(mx, y);
      ctx.moveTo(mx + width, y);
      ctx.lineTo(mx + width + 6, y);
      ctx.textBaseline = "middle";
      ctx.textAlign = "right";
      ctx.fillText(label, mx - 8, y);
      ctx.textAlign = "left";
      ctx.fillText(label, mx + width + 8, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  if (opts.title) {
    ctx.save();
    ctx.fillStyle = "#111";
    ctx.font = `600 18px "Space Grotesk", sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillText(opts.title, mx || 12, titleH / 2 + 4, out.width - 24);
    ctx.restore();
  }

  const pad = 14;
  if (opts.north) drawNorthArrow(ctx, mx + width - pad - 22, my + pad + 18);
  if (opts.scale) drawScaleBar(ctx, mx + pad + 6, my + height - pad - 6, bounds, zoom, Math.min(200, width / 4));
  if (opts.legend) drawLegend(ctx, mx + width - pad, my + height - pad, opts.legend);
  return out;
}
