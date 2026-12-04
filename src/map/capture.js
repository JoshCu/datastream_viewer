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
//     touch: false,  // true: one-finger drags too (down / move / up, no click)
//   });
// where p = { x, y, lngLat, originalEvent }. The most recent capture wins;
// release() hands the pointer back (to the one before, if any). With
// `touch`, a second finger ends the stroke and is left to MapLibre, so a
// pinch still zooms.
// ====================================================================
import { map } from "../state.js";

const stack = [];
let installed = false;
let dragging = false;
let touchDrag = null; // { owner, last } while a capture holds a one-finger drag

const top = () => stack[stack.length - 1] ?? null;

function pointOf(e, at = e) {
  const r = map.getCanvasContainer().getBoundingClientRect();
  const x = at.clientX - r.left;
  const y = at.clientY - r.top;
  return { x, y, lngLat: map.unproject([x, y]), originalEvent: e };
}

function endTouch() {
  if (!touchDrag) return;
  const { owner, last } = touchDrag;
  touchDrag = null;
  if (stack.includes(owner)) owner.up?.(last);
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

  el.addEventListener(
    "touchstart",
    (e) => {
      const c = top();
      if (!c?.touch || !onCanvas(e)) return;
      if (e.touches.length > 1) return endTouch(); // a pinch: MapLibre's
      swallow(e);
      const p = pointOf(e, e.touches[0]);
      touchDrag = { owner: c, last: p };
      c.down?.(p);
    },
    { capture: true, passive: false },
  );
  el.addEventListener(
    "touchmove",
    (e) => {
      if (!touchDrag || e.touches.length > 1) return;
      swallow(e);
      touchDrag.last = pointOf(e, e.touches[0]);
      touchDrag.owner.move?.(touchDrag.last, true);
    },
    { capture: true, passive: false },
  );
  el.addEventListener("touchend", endTouch, true);
  el.addEventListener("touchcancel", endTouch, true);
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
    if (touchDrag?.owner === c) touchDrag = null;
    syncCursor();
  };
}

export const pointerCaptured = () => stack.length > 0;
