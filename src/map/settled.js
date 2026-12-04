// ====================================================================
// "The camera stopped moving": the first `idle` after a `movestart`, once per
// gesture. Plain `idle` also fires after every feature-state write, so
// painters that requery the view on idle would loop; this fires only after
// a move (ctx.onMap("settled") in plugins/host.js, and the core painters in
// map/init.js).
// ====================================================================
import { map } from "../state.js";

const listeners = new Set();
let moved = false;
let watching = false;

export function onSettled(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Called once the map exists (map/init.js).
export function watchSettled() {
  if (watching) return;
  watching = true;
  map.on("movestart", () => {
    moved = true;
  });
  map.on("idle", () => {
    if (!moved) return;
    moved = false;
    for (const fn of listeners) fn();
  });
}
