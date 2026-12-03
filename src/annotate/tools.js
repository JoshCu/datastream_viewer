// ====================================================================
// Pointer input for the annotation tools.
//
// While a tool is active the annotations own the map's left clicks: a
// capture-phase listener on the map container sees mousedown / click /
// dblclick before MapLibre does and stops the ones the tool uses, so a click
// that places a marker doesn't also open a reach's hydrograph, and a drag
// that draws a rectangle doesn't pan. (This is what the plugin spec's
// `ctx.clicks.capture({ down, move, up })` will provide.) Only events on the
// canvas are taken; the map's buttons and popups work as usual. The wheel and
// right-drag still zoom and rotate.
//
//   select           click a mark to select it, drag it to move it
//   marker, text     click to place (a drag still pans)
//   line, arrow      drag for a straight one, or click vertices and
//                    double-click / Enter to finish
//   polygon          click vertices (a drag still pans), double-click / Enter
//   freehand         drag
//   rect, circle     drag (a circle from its centre)
// ====================================================================
import { map } from "../state.js";
import { annotAt } from "./layers.js";
import {
  addAnnot,
  annotById,
  checkpoint,
  circleRing,
  haversine,
  makeAnnot,
  mercX,
  mercY,
  redo,
  removeAnnot,
  select,
  selectedId,
  setDraft,
  touch,
  translate,
  undo,
} from "./store.js";

const DRAG_PX = 4; // movement that turns a press into a drag
const SAME_PX = 3; // vertices closer than this on screen are one

let tool = null;
let newStyle = () => ({});
let isActive = () => false;
const toolListeners = new Set();
const placedListeners = new Set();
const editListeners = new Set();

let press = null; // { x, y, lngLat } at mousedown
let gesture = null; // a drag in progress: { kind, … }
let vertices = null; // [{ x, y, lngLat }] for click-built lines and polygons
let hover = null; // last pointer position over the map, for the rubber band

export const annotTool = () => tool;
export const onToolChange = (fn) => toolListeners.add(fn);
// A marker or text was just placed (the panel focuses its label).
export const onPlaced = (fn) => placedListeners.add(fn);
// A selected marker or text was double-clicked.
export const onEditRequest = (fn) => editListeners.add(fn);

export function setAnnotTool(t) {
  cancelDrawing();
  tool = t;
  const el = map.getContainer();
  el.classList.toggle("annot-drawing", Boolean(t) && t !== "select");
  el.classList.toggle("annot-selecting", t === "select");
  for (const fn of toolListeners) fn(tool);
}

export const isDrawing = () => Boolean(vertices || gesture?.draws);

// ---- Helpers -------------------------------------------------------------

function pointOf(e) {
  const r = map.getCanvasContainer().getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  return { x, y, lngLat: map.unproject([x, y]) };
}

const ll = (p) => [p.lngLat.lng, p.lngLat.lat];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const onCanvas = (e) => map.getCanvasContainer().contains(e.target);

function swallow(e) {
  e.stopPropagation();
  e.preventDefault();
}

function finishShape(kind, geometry) {
  setDraft(null);
  const f = makeAnnot(kind, geometry, newStyle(kind));
  addAnnot(f);
  if (kind === "marker" || kind === "text") for (const fn of placedListeners) fn(f);
}

// Ramer–Douglas–Peucker on screen points, so a freehand stroke keeps the
// shape it had on screen with far fewer vertices.
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const A = pts[a];
    const B = pts[b];
    const len = Math.hypot(B.x - A.x, B.y - A.y) || 1e-9;
    let best = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((B.x - A.x) * (A.y - pts[i].y) - (A.x - pts[i].x) * (B.y - A.y)) / len;
      if (d > best) {
        best = d;
        at = i;
      }
    }
    if (best > tol) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const lineDraft = (kind, pts) => makeAnnot(kind, { type: "LineString", coordinates: pts.map(ll) }, newStyle(kind));

function rectGeometry(a, b) {
  const corners = [
    [a.x, a.y],
    [b.x, a.y],
    [b.x, b.y],
    [a.x, b.y],
    [a.x, a.y],
  ].map((p) => map.unproject(p).toArray());
  return { type: "Polygon", coordinates: [corners] };
}

const circleGeometry = (c, edge) => ({
  type: "Polygon",
  coordinates: [circleRing(ll(c), haversine(ll(c), ll(edge)))],
});

// ---- Click-built lines and polygons ----------------------------------------

function showVertices() {
  const pts = hover && vertices.length ? [...vertices, hover] : vertices;
  if (tool === "polygon") {
    const ring = pts.map(ll);
    if (ring.length >= 3) setDraft(makeAnnot("polygon", { type: "Polygon", coordinates: [[...ring, ring[0]]] }, newStyle("polygon")));
    else setDraft(lineDraft("polygon", pts));
  } else {
    setDraft(lineDraft(tool, pts));
  }
}

function addVertex(p) {
  vertices ??= [];
  const last = vertices[vertices.length - 1];
  if (!last || dist(last, p) > SAME_PX) vertices.push(p);
  showVertices();
}

export function finishVertices() {
  if (!vertices) return;
  const pts = vertices;
  const kind = tool;
  vertices = null;
  hover = null;
  setDraft(null);
  if (kind === "polygon" && pts.length >= 3) {
    const ring = pts.map(ll);
    finishShape("polygon", { type: "Polygon", coordinates: [[...ring, ring[0]]] });
  } else if (kind !== "polygon" && pts.length >= 2) {
    finishShape(kind, { type: "LineString", coordinates: pts.map(ll) });
  }
}

export function cancelDrawing() {
  vertices = null;
  hover = null;
  gesture = null;
  press = null;
  setDraft(null);
}

// Backspace while clicking out a line: drop the last vertex.
function popVertex() {
  if (!vertices) return false;
  vertices.pop();
  if (!vertices.length) cancelDrawing();
  else showVertices();
  return true;
}

// ---- Events ----------------------------------------------------------------

function onMouseDown(e) {
  if (!tool || e.button !== 0 || !onCanvas(e)) return;
  const p = pointOf(e);
  press = p;
  if (tool === "select") {
    const aid = annotAt(p);
    select(aid);
    if (aid === null) return; // empty map: let it pan
    swallow(e);
    const f = annotById(aid);
    gesture = { kind: "move", aid, start: p, geometry: f.geometry, moved: false };
  } else if (tool === "freehand") {
    swallow(e);
    gesture = { kind: "freehand", draws: true, pts: [p] };
  } else if (tool === "rect" || tool === "circle") {
    swallow(e);
    gesture = { kind: tool, draws: true, start: p };
  } else if (tool === "line" || tool === "arrow") {
    swallow(e);
    gesture = { kind: "segment", start: p };
  }
  // marker, text, polygon: a click acts, a drag pans.
}

function onMouseMove(e) {
  if (!tool) return;
  const p = pointOf(e);
  if (gesture) {
    if (gesture.kind === "move") {
      if (!gesture.moved && dist(p, gesture.start) < DRAG_PX) return;
      if (!gesture.moved) checkpoint();
      gesture.moved = true;
      const f = annotById(gesture.aid);
      if (!f) return;
      const s = gesture.start.lngLat;
      f.geometry = translate(gesture.geometry, mercX(p.lngLat.lng) - mercX(s.lng), mercY(p.lngLat.lat) - mercY(s.lat));
      touch();
    } else if (gesture.kind === "freehand") {
      const last = gesture.pts[gesture.pts.length - 1];
      if (dist(last, p) >= 2) {
        gesture.pts.push(p);
        setDraft(lineDraft("freehand", gesture.pts));
      }
    } else if (gesture.kind === "rect") {
      setDraft(makeAnnot("rect", rectGeometry(gesture.start, p), newStyle("rect")));
    } else if (gesture.kind === "circle") {
      setDraft(makeAnnot("circle", circleGeometry(gesture.start, p), newStyle("circle")));
    } else if (gesture.kind === "segment") {
      if (!vertices && (gesture.draws || dist(p, gesture.start) >= DRAG_PX)) {
        gesture.draws = true;
        setDraft(lineDraft(tool, [gesture.start, p]));
      }
    }
    return;
  }
  if (vertices && onCanvas(e)) {
    hover = p;
    showVertices();
  }
}

function onMouseUp(e) {
  if (!gesture || e.button !== 0) return;
  const g = gesture;
  gesture = null;
  const p = pointOf(e);
  if (g.kind === "freehand") {
    const pts = simplify(g.pts, 0.75);
    setDraft(null);
    if (pts.length >= 2) finishShape("freehand", { type: "LineString", coordinates: pts.map(ll) });
  } else if (g.kind === "rect" || g.kind === "circle") {
    setDraft(null);
    if (dist(p, g.start) >= DRAG_PX) {
      finishShape(g.kind, g.kind === "rect" ? rectGeometry(g.start, p) : circleGeometry(g.start, p));
    }
  } else if (g.kind === "segment") {
    if (g.draws) {
      setDraft(null);
      finishShape(tool, { type: "LineString", coordinates: [ll(g.start), ll(p)] });
    } else {
      addVertex(p);
    }
  }
}

function onClick(e) {
  if (!tool || !onCanvas(e)) return;
  swallow(e); // nothing else reacts to a click while annotating
  const p = pointOf(e);
  if (press && dist(press, p) > DRAG_PX) return; // that was a pan
  if (tool === "marker" || tool === "text") {
    finishShape(tool, { type: "Point", coordinates: ll(p) });
  } else if (tool === "polygon") {
    addVertex(p);
  }
}

function onDblClick(e) {
  if (!tool || !onCanvas(e)) return;
  swallow(e); // no double-click zoom
  if (vertices) {
    finishVertices();
    return;
  }
  if (tool === "select") {
    const f = annotById(annotAt(pointOf(e)));
    if (f) for (const fn of editListeners) fn(f);
  }
}

const typing = (e) => e.target.closest?.("input, textarea, select, [contenteditable]");

function onKeyDown(e) {
  if (typing(e) || !isActive()) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    cancelDrawing();
    if (e.shiftKey) redo();
    else undo();
  } else if (mod && e.key.toLowerCase() === "y") {
    e.preventDefault();
    redo();
  } else if (e.key === "Escape") {
    if (isDrawing()) cancelDrawing();
    else if (selectedId() !== null) select(null);
    else if (tool) setAnnotTool(null);
  } else if (e.key === "Enter" && vertices) {
    finishVertices();
  } else if (e.key === "Backspace" || e.key === "Delete") {
    if (popVertex()) e.preventDefault();
    else if (selectedId() !== null) {
      e.preventDefault();
      removeAnnot(selectedId());
    }
  }
}

/**
 * `style(kind)` gives a new mark's style properties; `active()` says whether
 * the keyboard shortcuts apply (the panel's open, or a tool is on).
 */
export function setupAnnotTools({ style, active }) {
  newStyle = style;
  isActive = () => Boolean(tool) || active();
  const el = map.getContainer();
  el.addEventListener("mousedown", onMouseDown, true);
  el.addEventListener("click", onClick, true);
  el.addEventListener("dblclick", onDblClick, true);
  window.addEventListener("mousemove", onMouseMove);
  window.addEventListener("mouseup", onMouseUp);
  document.addEventListener("keydown", onKeyDown);
  map.getCanvasContainer().addEventListener("mouseleave", () => {
    if (!vertices) return;
    hover = null;
    showVertices();
  });
}
