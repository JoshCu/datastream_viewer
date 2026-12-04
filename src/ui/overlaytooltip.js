// ====================================================================
// Hover tooltip for the sections plugins add (ctx.hover.section: forcing's
// catchment, rain's cell or catchment, HUC's hydrologic units), each read at
// its own clock. They can be up at once, as a section each, while their data
// shows. A section may name an outline: a divide ({ divide: id }) or a cell
// ({ key, ring }).
//
// It hangs below-left of the cursor, since the other tooltips take the right
// (reach and gage below, flood above) and can be up at the same time.
// ====================================================================
import { map } from "../state.js";
import {
  DIVIDE_FEATURE,
  HOVER_CELL_SOURCE,
  HOVER_DIVIDE_LAYER,
  HOVER_DIVIDE_STATE,
} from "../config.js";
import { labeledRow } from "./dom.js";

const $ = (id) => document.getElementById(id);
const CURSOR_GAP = 15;
const EDGE_PAD = 8;

// A section shows while its data does, whatever its panel is doing.
// Plugins' sections: { order, enabled(), rows(point, lngLat) -> { title,
// rows: [[label, value]], outline? } | null }, by order.
const sections = [];
const sectionsOn = () => sections.some((s) => s.enabled());

export function addHoverSection(section) {
  sections.push(section);
  sections.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  return () => {
    const i = sections.indexOf(section);
    if (i >= 0) sections.splice(i, 1);
  };
}

const row = (label, value) => labeledRow(label, value, { prefix: "tooltip" });

function titleEl(text) {
  const el = document.createElement("div");
  el.className = "tooltip-title";
  el.textContent = text;
  return el;
}

// ---- The outlines ------------------------------------------------------

let outlinedDivide = null;
let outlinedCell = null; // its key (the section's own)

function outlineDivide(id) {
  if (id === outlinedDivide) return;
  const target = { ...DIVIDE_FEATURE, id: outlinedDivide };
  if (outlinedDivide != null) map.setFeatureState(target, { [HOVER_DIVIDE_STATE]: false });
  outlinedDivide = id;
  if (id == null) return;
  // Showing the layer reloads the divides tiles, so it's done once and left on.
  if (map.getLayoutProperty(HOVER_DIVIDE_LAYER, "visibility") !== "visible") {
    map.setLayoutProperty(HOVER_DIVIDE_LAYER, "visibility", "visible");
  }
  map.setFeatureState({ ...DIVIDE_FEATURE, id }, { [HOVER_DIVIDE_STATE]: true });
}

function outlineCell(cell) {
  const key = cell?.key ?? null;
  if (key === outlinedCell) return;
  outlinedCell = key;
  map.getSource(HOVER_CELL_SOURCE)?.setData({
    type: "FeatureCollection",
    features: cell
      ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: cell.ring } }]
      : [],
  });
}

// ---- The contents ------------------------------------------------------

function section({ title, rows }) {
  return [titleEl(title), ...rows.map(([label, value]) => row(label, value))];
}

// ---- Tracking the cursor -----------------------------------------------

let pointer = null; // { point, lngLat }, while over the map
let size = null; // { w, h, mapH, minX }, measured when the contents change
let shown = []; // the sections' answers for the pointer
let shownKey = "";

function hide() {
  outlineDivide(null);
  outlineCell(null);
  shown = [];
  shownKey = "";
  $("overlayTooltip").classList.remove("visible");
}

function place() {
  const tooltip = $("overlayTooltip");
  const { x, y } = pointer.point;
  let left = x - CURSOR_GAP - size.w;
  if (left < size.minX) left = x + CURSOR_GAP;
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${Math.max(EDGE_PAD, Math.min(y + CURSOR_GAP, size.mapH - EDGE_PAD - size.h))}px`;
}

// Fill and place the tooltip for what's outlined now; hidden if nothing is.
function render() {
  const tooltip = $("overlayTooltip");
  if (!shown.length) {
    tooltip.classList.remove("visible");
    return;
  }
  const nodes = [];
  for (const v of shown) nodes.push(...section(v));
  tooltip.replaceChildren(...nodes);
  // The map runs under the sidebar, so that's the edge on the left (the sidebar
  // slides off screen when hidden).
  const minX = Math.max(0, document.querySelector(".sidebar").getBoundingClientRect().right) + EDGE_PAD;
  size = { w: tooltip.offsetWidth, h: tooltip.offsetHeight, mapH: map.getCanvas().clientHeight, minX };
  place();
  tooltip.classList.add("visible");
}

// What's under the pointer now. Sets the outlines; true if they changed.
function locate() {
  const answers = sections
    .filter((s) => s.enabled())
    .map((s) => s.rows(pointer.point, pointer.lngLat))
    .filter(Boolean);
  const outlines = answers.map((a) => a.outline).filter(Boolean);
  const divide = outlines.find((o) => o.divide != null)?.divide ?? null;
  const cell = outlines.find((o) => o.ring) ?? null;
  const key = JSON.stringify(answers);
  const changed = key !== shownKey || divide !== outlinedDivide || (cell?.key ?? null) !== outlinedCell;
  outlineDivide(divide);
  outlineCell(cell);
  shown = answers;
  shownKey = key;
  return changed;
}

function onMove(e) {
  pointer = { point: e.point, lngLat: e.lngLat };
  if (map.isMoving()) return;
  if (!sectionsOn()) {
    hide();
    return;
  }
  if (locate()) render();
  else if ($("overlayTooltip").classList.contains("visible")) place();
}

function onLeave() {
  pointer = null;
  hide();
}

// The data under a still cursor changed (a section's clock moved). `reset`:
// the outline's feature-state was wiped (a forcing run cleared).
export function refreshOverlayTooltip({ reset = false } = {}) {
  if (reset) outlinedDivide = null;
  if (!pointer || map.isMoving()) return;
  locate();
  render();
}

export function setupOverlayTooltip() {
  map.on("mousemove", onMove);
  map.on("movestart", hide); // the map slides out from under it
  map.getCanvas().addEventListener("mouseleave", onLeave);
}
