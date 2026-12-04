// ====================================================================
// Map right-click menu: forcings, hydrograph and upstream highlight for
// whatever is under the cursor, plus what plugins add (ctx.contextMenu in
// plugins/host.js: winds aloft at that point).
//
// Items come from providers, in `order`:
//   addContextMenuItems({ order, items: ({ point, lngLat, catchment, reach })
//     => [{ label, hint?, disabled?, action }] })
// `catchment` (the core divides query) and `reach` (on the active run's
// network, null with no run) are worked out once per opening.
//
// A right-drag rotates/pitches the map, so the menu only opens for a right
// click that didn't move. Where the browser fires `contextmenu` on mousedown
// (Linux, macOS) the menu waits for the mouseup; where it fires after the
// mouseup (Windows) it opens straight away if the pointer stayed put. A
// touch long-press fires `contextmenu` with no mouse sequence and opens too.
// ====================================================================
import { state, map } from "../state.js";
import { reachSetOf } from "../config.js";
import { catchmentAt } from "../map/divides.js";
import { hasForcingSource } from "../forcing/loader.js";
import { isUpstreamHighlighted, reachAt, toggleUpstreamHighlight } from "../map/interactions.js";
import { showFeatureInfo } from "./infopanel.js";
import { openCatchmentHydrograph } from "./hydrograph.js";
// maplibregl is a global provided by the CDN <script> in index.html.

const CLICK_SLOP_PX = 4;

let menu = null;
const providers = []; // { order, items }

export function addContextMenuItems(provider) {
  providers.push(provider);
  providers.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return () => {
    const i = providers.indexOf(provider);
    if (i >= 0) providers.splice(i, 1);
  };
}

export function setupContextMenu() {
  menu = document.createElement("div");
  menu.className = "map-context-menu";
  menu.setAttribute("role", "menu");
  document.body.appendChild(menu);

  const container = map.getCanvasContainer();
  let down = null; // client position of the right-button mousedown
  let held = false;
  let pending = null; // contextmenu seen while the button is still down

  container.addEventListener("mousedown", (e) => {
    if (e.button === 2) {
      down = { x: e.clientX, y: e.clientY };
      held = true;
    }
  });
  window.addEventListener("mouseup", (e) => {
    if (e.button !== 2 || !held) return;
    held = false;
    if (pending && still(down, e)) open(pending.x, pending.y);
    pending = null;
  });
  container.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    if (held) {
      pending = at;
      return;
    }
    if (!down || still(down, e)) open(at.x, at.y);
    down = null;
  });

  // Anything else dismisses it.
  document.addEventListener("mousedown", (e) => {
    if (!menu.contains(e.target)) close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  map.on("movestart", close);
  map.on("wheel", close);
}

function still(from, e) {
  return Math.hypot(e.clientX - from.x, e.clientY - from.y) <= CLICK_SLOP_PX;
}

function close() {
  menu?.classList.remove("visible");
}

// The core's own items.
addContextMenuItems({
  order: 10,
  items: ({ lngLat, catchment }) =>
    catchment
      ? [
          hasForcingSource()
            ? { label: `Forcings for cat-${catchment.id}`, action: () => openCatchmentHydrograph(catchment.id, [lngLat.lng, lngLat.lat]) }
            : { label: `Forcings for cat-${catchment.id}`, hint: "Pick a forcing cycle first", disabled: true },
        ]
      : [],
});
addContextMenuItems({
  order: 20,
  items: ({ reach }) =>
    reach
      ? [{ label: `Hydrograph for ${reachSetOf(state.data).label(reach.id, state.data)}`, action: () => showFeatureInfo(reach) }]
      : [],
});
addContextMenuItems({
  order: 30,
  items: ({ catchment, lngLat }) =>
    catchment
      ? [
          {
            label: isUpstreamHighlighted(catchment)
              ? "Clear upstream highlight"
              : `Highlight upstream of cat-${catchment.id}`,
            action: () => toggleUpstreamHighlight(catchment, lngLat),
          },
        ]
      : [],
});

function itemsAt(point, lngLat) {
  const at = { point, lngLat, catchment: catchmentAt(point), reach: state.data ? reachAt(point) : null };
  return providers.flatMap((p) => {
    try {
      return p.items(at) ?? [];
    } catch (err) {
      console.error("Context menu item failed", err);
      return [];
    }
  });
}

function open(clientX, clientY) {
  const rect = map.getCanvas().getBoundingClientRect();
  const point = new maplibregl.Point(clientX - rect.left, clientY - rect.top);
  const items = itemsAt(point, map.unproject(point));
  if (!items.length) {
    close();
    return;
  }

  menu.replaceChildren(
    ...items.map(({ label, hint, disabled, action }) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "map-context-item";
      btn.setAttribute("role", "menuitem");
      btn.textContent = label;
      if (hint) {
        const sub = document.createElement("span");
        sub.className = "map-context-hint";
        sub.textContent = hint;
        btn.appendChild(sub);
      }
      btn.disabled = !!disabled;
      btn.addEventListener("click", () => {
        close();
        action?.();
      });
      return btn;
    }),
  );

  // Place it at the cursor, flipped to stay on screen.
  menu.classList.add("visible");
  const { offsetWidth: w, offsetHeight: h } = menu;
  const x = clientX + w > window.innerWidth - 4 ? clientX - w : clientX;
  const y = clientY + h > window.innerHeight - 4 ? clientY - h : clientY;
  menu.style.left = `${Math.max(4, x)}px`;
  menu.style.top = `${Math.max(4, y)}px`;
}
