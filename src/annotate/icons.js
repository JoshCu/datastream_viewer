// ====================================================================
// Images for the annotation layers, drawn on a canvas when MapLibre first
// asks for one (`styleimagemissing`), so any colour works without a sprite.
//
// Ids carry everything the drawing needs:
//   annot-icon:<icon>:<#color>   a marker (pin, or a round badge with a glyph)
//   annot-arrow:<#color>         an arrowhead, tip up at the image's top edge
//   annot-box:<box>:<#color>     a text box background (stretchable)
// ====================================================================

const RATIO = 2; // drawn at 2× for sharp edges on high-DPI screens

// Glyphs on a 24 × 24 grid, stroked white inside a badge (lucide-style).
// `fill: true` fills the path instead.
export const ICONS = [
  { key: "pin", label: "Pin" },
  { key: "dot", label: "Dot" },
  { key: "star", label: "Star", path: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z", fill: true },
  { key: "flag", label: "Flag", path: "M6 21V4M6 4s1.5-1 4-1 4 2 6.5 2S19 4 19 4v9s-1 1-2.5 1-4-2-6.5-2-4 1-4 1" },
  { key: "warning", label: "Warning", path: "M12 3L2.5 20h19zM12 10v4M12 17.2v.1" },
  { key: "info", label: "Info", path: "M12 11v6M12 7.2v.1" },
  { key: "question", label: "Question", path: "M9.2 9a3 3 0 0 1 5.7 1c0 2-2.9 2.6-2.9 4M12 17.5v.1" },
  { key: "camera", label: "Photo", path: "M3 8h3.5L8.5 5h7l2 3H21v11H3zM15.5 13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0" },
  { key: "home", label: "Building", path: "M4 10l8-6 8 6v10H4zM10 20v-6h4v6" },
  { key: "drop", label: "Water", path: "M12 3.5l5 5.5a7 7 0 1 1-10 0z" },
  { key: "gauge", label: "Gauge", path: "M4 17a8 8 0 1 1 16 0M12 17l4-5M12 17v.1" },
  { key: "tree", label: "Tree", path: "M12 3l6 8h-3l4 6H5l4-6H6zM12 17v4" },
  { key: "check", label: "Check", path: "M5 12.5l4.5 4.5L19 7.5" },
  { key: "cross", label: "Cross", path: "M6 6l12 12M18 6L6 18" },
  { key: "plus", label: "Plus", path: "M12 5v14M5 12h14" },
  { key: "triangle", label: "Triangle", path: "M12 5l7.5 13h-15z", fill: true },
  { key: "square", label: "Square", path: "M6.5 6.5h11v11h-11z", fill: true },
];

const iconByKey = Object.fromEntries(ICONS.map((i) => [i.key, i]));

// Where a marker's point is on its image: a pin stands on it.
export const iconAnchor = (key) => (key === "pin" ? "bottom" : "center");

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w * RATIO;
  c.height = h * RATIO;
  const ctx = c.getContext("2d");
  ctx.scale(RATIO, RATIO);
  return { c, ctx };
}

const pixels = ({ c, ctx }) => ctx.getImageData(0, 0, c.width, c.height);

function drawMarker(icon, color) {
  if (icon.key === "pin") {
    const k = canvas(28, 38);
    const { ctx } = k;
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = color;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(14, 36);
    ctx.bezierCurveTo(14, 36, 3, 23, 3, 14);
    ctx.arc(14, 14, 11, Math.PI, 0);
    ctx.bezierCurveTo(25, 23, 14, 36, 14, 36);
    ctx.closePath();
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(14, 14, 4.2, 0, Math.PI * 2);
    ctx.fill();
    return pixels(k);
  }
  const size = icon.key === "dot" ? 16 : 30;
  const k = canvas(size, size);
  const { ctx } = k;
  const r = size / 2 - 2;
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2;
  ctx.stroke();
  if (icon.path) {
    const s = 18 / 24;
    ctx.translate((size - 18) / 2, (size - 18) / 2);
    ctx.scale(s, s);
    const path = new Path2D(icon.path);
    ctx.strokeStyle = ctx.fillStyle = "#fff";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (icon.fill) ctx.fill(path);
    else ctx.stroke(path);
  }
  return pixels(k);
}

// Tip at (12, 0), base 20 wide at y = 20: the width at depth d below the tip
// is d, which annotate/layers.js relies on to hide the line's end under it.
function drawArrow(color) {
  const k = canvas(24, 24);
  const { ctx } = k;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(12, 0);
  ctx.lineTo(22, 20);
  ctx.lineTo(12, 16.5);
  ctx.lineTo(2, 20);
  ctx.closePath();
  ctx.fill();
  return pixels(k);
}

const BOX = 24; // px at 1×: 8 px rounded border, 8 px stretchable middle
function drawBox(box, color) {
  const k = canvas(BOX, BOX);
  const { ctx } = k;
  ctx.fillStyle = box === "dark" ? "rgba(17, 24, 39, 0.88)" : "rgba(255, 255, 255, 0.92)";
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(1, 1, BOX - 2, BOX - 2, 5);
  ctx.fill();
  ctx.stroke();
  return pixels(k);
}

// The image for an annotation id, as [ImageData, addImage options], or null.
export function annotImage(id) {
  const [kind, a, b] = id.split(":");
  if (kind === "annot-icon" && iconByKey[a]) return [drawMarker(iconByKey[a], b), { pixelRatio: RATIO }];
  if (kind === "annot-arrow") return [drawArrow(a), { pixelRatio: RATIO }];
  if (kind === "annot-box" && (a === "light" || a === "dark")) {
    const lo = 8 * RATIO;
    const hi = (BOX - 8) * RATIO;
    return [
      drawBox(a, b),
      { pixelRatio: RATIO, stretchX: [[lo, hi]], stretchY: [[lo, hi]], content: [lo - 2, lo - 2, hi + 2, hi + 2] },
    ];
  }
  return null;
}

// A small preview of a marker icon for the panel's picker (a data URL).
export function iconPreview(key, color) {
  const img = drawMarker(iconByKey[key], color);
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d").putImageData(img, 0, 0);
  return c.toDataURL();
}
