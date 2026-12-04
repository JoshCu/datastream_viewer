// ====================================================================
// Pointer captures (ctx.clicks.capture in plugins/host.js): while one is
// held it gets the map's left button exclusively. A capture-phase listener
// on the map container sees mousedown and click before MapLibre does and
// stops them, so a drag doesn't pan and a click doesn't also open a reach's
// hydrograph (the annotation tools do the same thing on their own). Only
// events on the canvas are taken: the map's buttons and popups work as
// usual, and the wheel and right-drag still zoom and rotate.
//
//   const release = capturePointer({
//     down(p), move(p, dragging), up(p), click(p),  // all optional
//     cursor: "crosshair",
//   });
// where p = { x, y, lngLat, originalEvent }. The most recent capture wins;
// release() hands the pointer back (to the one before, if any).
// ====================================================================
import { map } from "../state.js";

const stack = [];
let installed = false;
let dragging = false;

const top = () => stack[stack.length - 1] ?? null;

function pointOf(e) {
  const r = map.getCanvasContainer().getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  return { x, y, lngLat: map.unproject([x, y]), originalEvent: e };
}

const onCanvas = (e) => map.getCanvasContainer().contains(e.target);

function swallow(e) {
  e.stopPropagation();
  e.preventDefault();
}

function syncCursor() {
  map.getCanvas().style.cursor = top()?.cursor ?? "";
}

function install() {
  if (installed) return;
  installed = true;
  const el = map.getContainer();
  el.addEventListener(
    "mousedown",
    (e) => {
      const c = top();
      if (!c || e.button !== 0 || !onCanvas(e)) return;
      swallow(e);
      dragging = true;
      c.down?.(pointOf(e));
    },
    true,
  );
  el.addEventListener(
    "click",
    (e) => {
      const c = top();
      if (!c || !onCanvas(e)) return;
      swallow(e);
      c.click?.(pointOf(e));
    },
    true,
  );
  window.addEventListener("mousemove", (e) => {
    const c = top();
    if (c?.move && (dragging || onCanvas(e))) c.move(pointOf(e), dragging);
  });
  window.addEventListener("mouseup", (e) => {
    if (!dragging || e.button !== 0) return;
    dragging = false;
    top()?.up?.(pointOf(e));
  });
}

export function capturePointer(handlers) {
  install();
  const c = { ...handlers };
  stack.push(c);
  syncCursor();
  return () => {
    const i = stack.indexOf(c);
    if (i < 0) return;
    stack.splice(i, 1);
    if (i === stack.length) dragging = false;
    syncCursor();
  };
}

export const pointerCaptured = () => stack.length > 0;
