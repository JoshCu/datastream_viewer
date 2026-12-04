// ====================================================================
// Resize handles on the selected mark, while an annotation tool is on.
//
//   line, arrow, polygon   one per vertex: drag it to move that vertex
//   freehand               its box's corners: scale the stroke
//   rect                   its corners: the opposite corner stays put and
//                          the sides keep their direction
//   circle                 one on its east edge: the radius
//   marker, text           one at the corner: scales the icon / text size
//
// They're DOM elements over the map (in the map container, not the canvas
// container, so neither MapLibre nor the tools' capture listeners see their
// presses), placed on every render. A drag is one undo step.
// ====================================================================
import { map } from "../state.js";
import { annotVisible } from "./layers.js";
import { annotTool, onToolChange } from "./tools.js";
import {
  ICON_BASE_PX,
  annotLat,
  checkpoint,
  circleOf,
  circleRing,
  haversine,
  latOf,
  lngOf,
  mercX,
  mercY,
  onAnnotChange,
  rectCorners,
  rectFromCorners,
  selectedAnnot,
  sizeToPx,
  touch,
} from "./store.js";

const MIN_SIZE_PX = 4; // a scaled icon or text stops shrinking here

let overlay = null;
let handles = []; // [{ el, pos() → [x, y] | null, start(p), move(p) }]
let builtFor = null; // what the handles were built for: "aid:kind:count"
let builtOn = null; // and the feature object (undo swaps in copies)
let dragging = null;

const toMerc = ([lng, lat]) => [mercX(lng), mercY(lat)];
const fromMerc = ([x, y]) => [lngOf(x), latOf(y)];
const screen = (lngLat) => {
  const p = map.project(lngLat);
  return [p.x, p.y];
};
const lngLatAt = ([x, y]) => map.unproject([x, y]).toArray();

// ---- What each kind gets -------------------------------------------------------

function vertexHandles(f) {
  const polygon = f.geometry.type === "Polygon";
  const pts = () => (polygon ? f.geometry.coordinates[0] : f.geometry.coordinates);
  const n = polygon ? pts().length - 1 : pts().length;
  return Array.from({ length: n }, (_, i) => ({
    cursor: "move",
    pos: () => screen(pts()[i]),
    move: (p) => {
      const ll = lngLatAt(p);
      const list = pts();
      list[i] = ll;
      if (polygon && i === 0) list[list.length - 1] = ll;
    },
  }));
}

// Corner k of a Mercator box: 0 = min x min y, then round.
const boxCorner = (b, k) => [k === 1 || k === 2 ? b[2] : b[0], k >= 2 ? b[3] : b[1]];

function freehandHandles(f) {
  const box = () => {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const c of f.geometry.coordinates) {
      const [x, y] = toMerc(c);
      b[0] = Math.min(b[0], x);
      b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x);
      b[3] = Math.max(b[3], y);
    }
    return b;
  };
  return [0, 1, 2, 3].map((k) => ({
    cursor: k % 2 ? "nesw-resize" : "nwse-resize",
    pos: () => screen(fromMerc(boxCorner(box(), k))),
    start: () => {
      const b = box();
      return { from: f.geometry.coordinates.map(toMerc), o: boxCorner(b, (k + 2) % 4), c: boxCorner(b, k) };
    },
    move: (p, s) => {
      const [x, y] = toMerc(lngLatAt(p));
      const sx = Math.abs(s.c[0] - s.o[0]) > 1e-15 ? (x - s.o[0]) / (s.c[0] - s.o[0]) : 1;
      const sy = Math.abs(s.c[1] - s.o[1]) > 1e-15 ? (y - s.o[1]) / (s.c[1] - s.o[1]) : 1;
      f.geometry.coordinates = s.from.map(([qx, qy]) => fromMerc([s.o[0] + (qx - s.o[0]) * sx, s.o[1] + (qy - s.o[1]) * sy]));
    },
  }));
}

function rectHandles(f) {
  return [0, 1, 2, 3].map((i) => ({
    cursor: i % 2 ? "nesw-resize" : "nwse-resize",
    pos: () => screen(f.geometry.coordinates[0][i]),
    start: () => {
      const cs = rectCorners(f);
      const o = cs[(i + 2) % 4];
      const A = [cs[(i + 1) % 4][0] - o[0], cs[(i + 1) % 4][1] - o[1]];
      const B = [cs[(i + 3) % 4][0] - o[0], cs[(i + 3) % 4][1] - o[1]];
      return { o, A, B, det: A[0] * B[1] - A[1] * B[0] };
    },
    move: (p, { o, A, B, det }) => {
      if (!det) return;
      const [x, y] = toMerc(lngLatAt(p));
      const d = [x - o[0], y - o[1]];
      // d = s·A + t·B: the dragged corner, the sides through it.
      const s = (d[0] * B[1] - d[1] * B[0]) / det;
      const t = (A[0] * d[1] - A[1] * d[0]) / det;
      const cs = [];
      cs[(i + 2) % 4] = o;
      cs[(i + 1) % 4] = [o[0] + s * A[0], o[1] + s * A[1]];
      cs[(i + 3) % 4] = [o[0] + t * B[0], o[1] + t * B[1]];
      cs[i] = [o[0] + s * A[0] + t * B[0], o[1] + s * A[1] + t * B[1]];
      f.geometry = rectFromCorners(cs);
    },
  }));
}

function circleHandles(f) {
  return [
    {
      cursor: "ew-resize",
      pos: () => {
        const ring = f.geometry.coordinates[0];
        return screen(ring[Math.round((ring.length - 1) / 4)]);
      },
      start: () => circleOf(f),
      move: (p, { center }) => {
        const r = haversine(center, lngLatAt(p));
        if (r > 0) f.geometry = { type: "Polygon", coordinates: [circleRing(center, r)] };
      },
    },
  ];
}

let measureCtx = null;
// A text mark's box on screen, about its point: [halfWidth, halfHeight].
function textHalfBox(p, px) {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  measureCtx.font = `${px}px "Noto Sans", sans-serif`;
  const lines = (p.label || " ").split("\n");
  const w = Math.max(...lines.map((l) => measureCtx.measureText(l).width));
  return [w / 2 + 7, (lines.length * px * 1.2) / 2 + 4];
}

// A marker or text: one handle at the corner, scaling `prop` by the
// handle's distance from the mark's middle.
function pointHandles(f) {
  const marker = f.properties.kind === "marker";
  const prop = marker ? "iconSize" : "textSize";
  // [middle, corner] on screen.
  const geometry = () => {
    const p = f.properties;
    const [x, y] = screen(f.geometry.coordinates);
    const px = sizeToPx(p[prop], p.unit, annotLat(f), map.getZoom());
    if (!marker) {
      const [hw, hh] = textHalfBox(p, px);
      return [[x, y], [x + hw, y + hh]];
    }
    const s = px / ICON_BASE_PX;
    if (p.icon === "pin") return [[x, y - 19 * s], [x + 14 * s, y - 38 * s]];
    const half = (p.icon === "dot" ? 8 : 15) * s;
    return [[x, y], [x + half, y - half]];
  };
  return [
    {
      cursor: "nesw-resize",
      pos: () => geometry()[1],
      start: () => {
        const [mid, corner] = geometry();
        const p = f.properties;
        const px = sizeToPx(p[prop], p.unit, annotLat(f), map.getZoom());
        return { mid, d0: Math.hypot(corner[0] - mid[0], corner[1] - mid[1]), v0: p[prop], min: (p[prop] * MIN_SIZE_PX) / px };
      },
      move: (p, s) => {
        if (!s.d0) return;
        const k = Math.hypot(p[0] - s.mid[0], p[1] - s.mid[1]) / s.d0;
        f.properties[prop] = Number(Math.max(s.min, s.v0 * k).toPrecision(3));
      },
    },
  ];
}

const HANDLES = {
  line: vertexHandles,
  arrow: vertexHandles,
  polygon: vertexHandles,
  freehand: freehandHandles,
  rect: rectHandles,
  circle: circleHandles,
  marker: pointHandles,
  text: pointHandles,
};

// ---- Placing and dragging ------------------------------------------------------

const shown = () => Boolean(annotTool()) && annotVisible() && selectedAnnot();

function place() {
  for (const h of handles) {
    const p = h.pos();
    h.el.hidden = !p;
    if (p) h.el.style.transform = `translate(${p[0]}px, ${p[1]}px)`;
  }
}

function pointer(e) {
  const r = map.getCanvasContainer().getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

function build() {
  const f = shown() ? selectedAnnot() : null;
  const g = f?.geometry;
  const count = !g ? 0 : g.type === "Polygon" ? g.coordinates[0].length : g.type === "LineString" ? g.coordinates.length : 1;
  const key = f ? `${f.properties.aid}:${f.properties.kind}:${count}` : null;
  if ((key === builtFor && f === builtOn) || dragging) {
    // A drag swaps `f.geometry`, so the handles' closures keep reading the
    // live feature: they're rebuilt only when it's another mark.
    place();
    return;
  }
  builtFor = key;
  builtOn = f;
  overlay.replaceChildren();
  handles = !f
    ? []
    : (HANDLES[f.properties.kind]?.(f) ?? []).map((h) => {
        const el = document.createElement("div");
        el.className = "annot-handle";
        el.style.cursor = h.cursor;
        el.addEventListener("pointerdown", (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          el.setPointerCapture(e.pointerId);
          dragging = { h, f, s: h.start?.(pointer(e)), moved: false };
        });
        el.addEventListener("pointermove", (e) => {
          if (!dragging || dragging.h !== h) return;
          if (!dragging.moved) checkpoint();
          dragging.moved = true;
          h.move(pointer(e), dragging.s);
          touch();
        });
        const end = () => {
          if (dragging?.h !== h) return;
          dragging = null;
          build();
        };
        el.addEventListener("pointerup", end);
        el.addEventListener("pointercancel", end);
        overlay.append(el);
        return { ...h, el };
      });
  place();
}

export function setupAnnotHandles() {
  overlay = document.createElement("div");
  overlay.className = "annot-handles";
  map.getContainer().append(overlay);
  map.on("render", place);
  onToolChange(build);
  onAnnotChange((what) => {
    if (what !== "draft") build();
  });
}

// The layer entry's eye changed.
export const refreshAnnotHandles = () => overlay && build();
