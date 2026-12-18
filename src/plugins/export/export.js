// ====================================================================
// Render an area of the map at a chosen zoom to a PNG, with optional map
// furniture (title, frame with coordinate labels in a chosen frame, grid,
// north arrow, scale bar, legend; each box in a chosen corner).
//
// The live map does the drawing, so everything on it comes along: the run's
// feature-state colours, forcings, uploads. For the duration it's resized to
// the output's pixel size (pixel ratio 1, north up, flat), left to go idle so
// every tile and on-screen state is in, read in the frame it renders, and put
// back. deck.gl overlays (particles, radar) draw on their own canvas and
// aren't included.
// ====================================================================
import { map } from "../../state.js";
import { frameByKey, frameGrid, stepLabel } from "./exportgrid.js";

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

export const CORNERS = ["tl", "tr", "bl", "br"];

// Every box (north arrow, scale bar, legend) is drawn on this background, with
// an optional drop shadow so it stands off a busy map.
function panel(ctx, x, y, w, h, shadow, { radius = 4, circle = false } = {}) {
  ctx.save();
  if (shadow) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
  }
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.beginPath();
  if (circle) ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, Math.PI * 2);
  else ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
  ctx.restore();
}

function niceLength(m) {
  const p = 10 ** Math.floor(Math.log10(m));
  return [5, 2, 1].map((k) => k * p).find((v) => v <= m) ?? p;
}

// Each furniture item is { w, h, draw(ctx, x, y) } with (x, y) its box's
// top-left corner, so the layout can stack any of them in any corner.

function scaleBar([w, s, e, n], zoom, maxPx, shadow) {
  const lat = (s + n) / 2;
  const metresPerPx = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (TILE * 2 ** zoom);
  const metres = niceLength(maxPx * metresPerPx);
  const px = metres / metresPerPx;
  const label = metres >= 1000 ? `${metres / 1000} km` : `${metres} m`;
  return {
    w: px + 12,
    h: 30,
    draw(ctx, x0, y0) {
      panel(ctx, x0, y0, px + 12, 30, shadow);
      const x = x0 + 6;
      const y = y0 + 20;
      ctx.save();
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
    },
  };
}

function northArrow(shadow) {
  const size = 46;
  return {
    w: size,
    h: size,
    draw(ctx, x, y) {
      panel(ctx, x, y, size, size, shadow, { circle: true });
      const cx = x + size / 2;
      const cy = y + size / 2 - 4;
      ctx.save();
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
      ctx.fillText("N", cx, cy + 23);
      ctx.restore();
    },
  };
}

// legend: { title, min, max, colors }
function legendBox(legend, shadow) {
  const w = 220;
  const h = 54;
  return {
    w,
    h,
    draw(ctx, x, y) {
      panel(ctx, x, y, w, h, shadow);
      ctx.save();
      ctx.fillStyle = "#111";
      ctx.font = `11px ${FONT}`;
      ctx.textBaseline = "top";
      ctx.fillText(legend.title, x + 8, y + 6, w - 16);
      const grad = ctx.createLinearGradient(x + 8, 0, x + w - 8, 0);
      const n = legend.colors.length;
      // A stepped legend (bins) is solid blocks: each colour from i/n to (i+1)/n.
      if (legend.stepped) {
        legend.colors.forEach((c, i) => {
          grad.addColorStop(i / n, c);
          grad.addColorStop((i + 1) / n, c);
        });
      } else {
        legend.colors.forEach((c, i) => grad.addColorStop(i / Math.max(1, n - 1), c));
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x + 8, y + 22, w - 16, 10);
      ctx.fillStyle = "#111";
      ctx.fillText(legend.min, x + 8, y + 36);
      ctx.textAlign = "right";
      ctx.fillText(legend.max, x + w - 8, y + 36);
      ctx.restore();
    },
  };
}

// Stack each corner's items inward from it, `pad` from the map's edges.
function placeFurniture(ctx, items, mx, my, width, height) {
  const pad = 14;
  const gap = 8;
  for (const corner of CORNERS) {
    const right = corner[1] === "r";
    const bottom = corner[0] === "b";
    let y = bottom ? my + height - pad : my + pad;
    for (const item of items.filter((it) => it.corner === corner)) {
      const x = right ? mx + width - pad - item.w : mx + pad;
      if (bottom) y -= item.h;
      item.draw(ctx, x, y);
      y = bottom ? y - gap : y + item.h + gap;
    }
  }
}

function strokeLine(ctx, points, ox, oy) {
  ctx.moveTo(ox + points[0][0], oy + points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(ox + points[i][0], oy + points[i][1]);
}

// Labels along one edge, skipping any that would overlap the last one drawn.
function edgeLabels(ctx, lines, edge, place, minGap) {
  let last = -Infinity;
  const hits = lines.filter((l) => l[edge] !== null).sort((a, b) => a[edge] - b[edge]);
  for (const l of hits) {
    const size = minGap ?? ctx.measureText(l.label).width;
    const pos = l[edge];
    const lo = minGap ? pos : pos - size / 2;
    if (lo < last) continue;
    place(l, pos);
    last = (minGap ? pos : pos + size / 2) + (minGap ?? 6);
  }
}

// Compose the final image: `image` from renderMapImage plus the options
// { title, frame, grid, crs, gridStep, north, scale, legends, shadow,
//   northPos, scalePos, legendPos } (legends: [see legendBox]; *Pos: a CORNERS
// key; crs: an exportgrid.js FRAMES key; gridStep in the frame's units, or
// null for automatic).
export function composeExport(image, bounds, zoom, opts) {
  const { width, height } = image;
  const [w, s, e, n] = bounds;
  const a = merc(w, n);
  const b = merc(e, s);
  const toPx = (lng, lat) => {
    const p = merc(lng, lat);
    return [((p.x - a.x) / (b.x - a.x)) * width, ((p.y - a.y) / (b.y - a.y)) * height];
  };
  const grid = opts.frame || opts.grid ? frameGrid(opts.crs, opts.gridStep, bounds, width, height, toPx) : null;

  // The side margins fit the widest y label (UTM northings run long).
  const measure = document.createElement("canvas").getContext("2d");
  measure.font = `11px ${FONT}`;
  const labelW = grid ? Math.max(0, ...grid.ys.map((l) => measure.measureText(l.label).width)) : 0;
  const side = opts.frame ? Math.max(64, Math.ceil(labelW) + 18) : 0;
  const margin = opts.frame ? 64 : 0;
  const titleH = opts.title ? 36 : 0;
  const out = document.createElement("canvas");
  out.width = width + 2 * side;
  out.height = height + 2 * margin + titleH;
  const ctx = out.getContext("2d");
  const mx = side;
  const my = margin + titleH;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(image, mx, my);

  if (opts.grid) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(mx, my, width, height);
    ctx.clip();
    // Dark dashes on a pale halo, so the grid reads on light and dark maps.
    ctx.beginPath();
    for (const l of [...grid.xs, ...grid.ys]) strokeLine(ctx, l.points, mx + 0.5, my + 0.5);
    ctx.strokeStyle = "rgba(255,255,255,0.6)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = "rgba(20,20,20,0.75)";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    if (!opts.frame) {
      // No margin to label in: label the lines inside the map.
      ctx.setLineDash([]);
      ctx.font = `10px ${FONT}`;
      ctx.lineWidth = 3;
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.fillStyle = "#111";
      const text = (t, x, y) => {
        ctx.strokeText(t, x, y);
        ctx.fillText(t, x, y);
      };
      ctx.textBaseline = "top";
      edgeLabels(ctx, grid.xs, "top", (l, px) => text(l.label, mx + px + 3, my + 3));
      ctx.textBaseline = "bottom";
      edgeLabels(ctx, grid.ys, "left", (l, py) => text(l.label, mx + 3, my + py - 2), 14);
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
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    edgeLabels(ctx, grid.xs, "top", (l, px) => {
      ctx.moveTo(mx + px, my - 6);
      ctx.lineTo(mx + px, my);
      ctx.fillText(l.label, mx + px, my - 8);
    });
    ctx.textBaseline = "top";
    edgeLabels(ctx, grid.xs, "bottom", (l, px) => {
      ctx.moveTo(mx + px, my + height);
      ctx.lineTo(mx + px, my + height + 6);
      ctx.fillText(l.label, mx + px, my + height + 8);
    });
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    edgeLabels(ctx, grid.ys, "left", (l, py) => {
      ctx.moveTo(mx - 6, my + py);
      ctx.lineTo(mx, my + py);
      ctx.fillText(l.label, mx - 8, my + py);
    }, 14);
    ctx.textAlign = "left";
    edgeLabels(ctx, grid.ys, "right", (l, py) => {
      ctx.moveTo(mx + width, my + py);
      ctx.lineTo(mx + width + 6, my + py);
      ctx.fillText(l.label, mx + width + 8, my + py);
    }, 14);
    ctx.stroke();
    // Which frame the labels are in, under the bottom labels.
    ctx.fillStyle = "#555";
    ctx.font = `10px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillText(`${grid.name} · grid ${stepLabel(frameByKey(opts.crs), grid.step)}`, mx, out.height - 8);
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

  const items = [];
  if (opts.north) items.push({ ...northArrow(opts.shadow), corner: opts.northPos ?? "tr" });
  if (opts.scale) items.push({ ...scaleBar(bounds, zoom, Math.min(200, width / 4), opts.shadow), corner: opts.scalePos ?? "bl" });
  for (const legend of opts.legends ?? []) {
    items.push({ ...legendBox(legend, opts.shadow), corner: opts.legendPos ?? "br" });
  }
  placeFurniture(ctx, items, mx, my, width, height);
  return out;
}
