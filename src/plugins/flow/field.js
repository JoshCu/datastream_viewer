// ====================================================================
// The flow field: which piece of the DEM to route, at what zoom, and when.
//
// The field is one mosaic over the view (plus a margin), at a zoom tied to
// the map's (flowState.detail below it, so a field cell is ~2 css px by
// default), stepped down until it fits FLOW_MAX_CELLS. With the camera
// pitched, the far ground is clipped a few screen-widths out, since it's
// sub-pixel anyway. A DEM worker (src/dem/) fetches and mosaics; the `field`
// task (worker/fieldtask.js) routes and packs.
//
// A new view first gets a coarse field (two zooms down: a sixteenth of the
// cells, mostly ancestor tiles that are already cached) when the current one
// doesn't cover it, so particles appear at once, then the full-resolution
// one. Each request carries an epoch; a newer view supersedes older ones.
//
// Terrain edits (dem/terrain.js) go with every request, and an edit asks
// for the field it's on to be rebuilt (rebuildFlowField), from the same
// (cached) tiles.
//
// With "Buildings in the terrain" on (dem/buildings.js), the basemap's
// building footprints over the box go too, when its cells are fine enough
// (BUILDING_MAX_CELL_M): the field task burns them in as the map's served
// DEM tiles are, so it routes round them and the particles ride the same
// surface the 3D terrain shows. The full field waits (a few seconds at
// most) for the building tiles in view to load; the coarse one is too
// coarse for buildings anyway.
// ====================================================================
import { map } from "../../state.js";
import { flowState } from "./state.js";
import { FLOW_MAX_CELLS } from "./constants.js";
import { deltasFor } from "../../dem/terrain.js";
import { demSource, visibleBox, boxAt } from "../../dem/source.js";
import { newDemWorker } from "../../dem/worker.js";
import { buildingsFor, buildingsWanted, buildingTilesReady, buildingTransfers } from "../../dem/buildings.js";

const COARSE_STEP = 2;
// The DEM worker task that routes a field (worker/fieldtask.js), by URL:
// the plugin resolves it (ctx.url) and hands it over in setup.
let FIELD_TASK = null;
export const setFieldTask = (url) => void (FIELD_TASK = url);
const DEBOUNCE_MS = 300;

let worker = null;
let epoch = 0;
let nextId = 0;
let installedId = -1;
let timer = null;
const pending = new Map(); // id -> { plan, coarse }
const fieldListeners = new Set();
const statusListeners = new Set();

export function onFlowField(fn) {
  fieldListeners.add(fn);
}

// fn({ kind: "loading" | "loaded" | "error" | "idle", text })
export function onFlowStatus(fn) {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

function status(kind, text) {
  for (const fn of statusListeners) fn({ kind, text });
}

function getWorker() {
  if (worker) return worker;
  worker = newDemWorker();
  worker.onmessage = onMessage;
  worker.onerror = (e) => status("error", e.message || "Flow worker failed");
  return worker;
}

// The zoom a field for the current view starts at: the map's, less
// flowState.detail.
export function fieldZoom(dem) {
  const tilesPerMapTile = 512 / dem.tileSize;
  const z = Math.round(map.getZoom() + Math.log2(tilesPerMapTile)) + flowState.detail;
  return Math.max(0, Math.min(dem.maxzoom, z));
}

// The field to build for `box`: at fieldZoom(), stepped down until it fits
// FLOW_MAX_CELLS.
function plan(dem, box) {
  for (let z = fieldZoom(dem); ; z--) {
    const p = boxAt(box, z, dem.tileSize);
    if (p.w * p.h <= FLOW_MAX_CELLS || z === 0) return p;
  }
}

// Does `f` (a field or plan) cover plan `p`'s box at the same zoom?
function covers(f, p) {
  return (
    f && f.z === p.z &&
    f.x0 <= p.x0 && f.y0 <= p.y0 &&
    f.x0 + f.w >= p.x0 + p.w && f.y0 + f.h >= p.y0 + p.h
  );
}

// The fraction of plan p's area that field f covers (any zoom).
function overlap(f, p) {
  if (!f) return 0;
  const k = 2 ** (p.z - f.z);
  const ax = Math.max(f.x0 * k, p.x0), bx = Math.min((f.x0 + f.w) * k, p.x0 + p.w);
  const ay = Math.max(f.y0 * k, p.y0), by = Math.min((f.y0 + f.h) * k, p.y0 + p.h);
  return bx > ax && by > ay ? ((bx - ax) * (by - ay)) / (p.w * p.h) : 0;
}

// The full-resolution plan last sent, while it's still worth waiting for
// (cleared if it fails, so the next move retries).
let lastPlan = null;
let fieldSummary = ""; // the installed field's status line
// The terrain was edited after the requests in flight were sent: rebuild
// once they've landed.
let rebuildAfterPending = false;

function send(dem, p, coarse, rebuild = false) {
  const id = nextId++;
  pending.set(id, { plan: p, coarse, rebuild });
  rebuildAfterPending = false;
  const buildings = buildingsFor(p, dem.tileSize)?.buildings ?? null;
  getWorker().postMessage({
    type: "task", module: FIELD_TASK, task: "field", epoch, id, ...p,
    url: dem.url, encoding: dem.encoding, tileSize: dem.tileSize,
    speedModel: flowState.speedModel, colorBy: flowState.colorBy,
    deltas: deltasFor(dem.tileSize * 2 ** p.z, p.x0, p.y0, p.w, p.h),
    buildings,
  }, buildingTransfers(buildings));
}

// The terrain under the field was edited: route the same box again.
export function rebuildFlowField() {
  const f = flowState.field;
  const dem = demSource();
  if (!f || !dem || !flowState.active) return;
  if (pending.size) {
    rebuildAfterPending = true;
    return;
  }
  status("loading", "Rerouting the edited terrain…");
  send(dem, { z: f.z, x0: f.x0, y0: f.y0, w: f.w, h: f.h }, false, true);
}

// Build a field for the current view if the one we have (or have asked for)
// doesn't cover it. `force` rebuilds regardless (a detail change).
export function refreshFlowField(force = false) {
  clearTimeout(timer);
  timer = null;
  if (!flowState.active) return;
  const dem = demSource();
  const boxes = dem && visibleBox();
  if (!boxes) {
    // The style or the DEM's TileJSON hasn't loaded yet.
    map.once("idle", () => refreshFlowField(force));
    return;
  }
  const p = plan(dem, boxes.outer);
  // What's on screen, at the zoom a new field would be built at: if the
  // field we have (complete, at that zoom) or the one on its way covers it,
  // there's nothing to do.
  const onScreen = boxAt(boxes.inner, p.z, dem.tileSize);
  const field = flowState.field;
  if (!force && field?.complete && covers(field, onScreen)) {
    // Back inside it after asking for somewhere else: that answer would now
    // be for the wrong view. (A rebuild for an edit is still wanted.)
    const reqs = [...pending.values()];
    if (reqs.some((r) => !r.rebuild)) {
      cancel(fieldSummary);
      if (reqs.some((r) => r.rebuild)) rebuildFlowField();
    }
    return;
  }
  if (!force && covers(lastPlan, onScreen)) return;
  lastPlan = p;
  cancel();
  status("loading", `Routing ${(p.w * p.h / 1e6).toFixed(1)}M cells at z${p.z}…`);
  if (p.z >= COARSE_STEP && overlap(flowState.field, p) < 0.9) {
    const k = 2 ** COARSE_STEP;
    const x0 = Math.floor(p.x0 / k), y0 = Math.floor(p.y0 / k);
    send(dem, {
      z: p.z - COARSE_STEP, x0, y0,
      w: Math.ceil((p.x0 + p.w) / k) - x0,
      h: Math.ceil((p.y0 + p.h) / k) - y0,
    }, true);
  }
  if (buildingsWanted(p, dem.tileSize)) {
    // The view's building tiles may still be loading after the move.
    const my = epoch;
    buildingTilesReady().then(() => {
      if (my === epoch && flowState.active) send(dem, p, false);
    });
  } else {
    send(dem, p, false);
  }
}

export function scheduleFlowField() {
  if (!flowState.active) return;
  clearTimeout(timer);
  timer = setTimeout(refreshFlowField, DEBOUNCE_MS);
}

// Drop every request in flight (the worker skips their routing too), and
// show `summary` as the status if given.
function cancel(summary) {
  epoch++;
  pending.clear();
  worker?.postMessage({ type: "cancel", epoch });
  if (summary) {
    lastPlan = null;
    status("loaded", summary);
  }
}

function onMessage({ data }) {
  const req = pending.get(data.id);
  if (data.epoch !== epoch || !req) return;
  pending.delete(data.id);
  if (rebuildAfterPending && !pending.size) queueMicrotask(rebuildFlowField);
  if (data.type === "error") {
    if (!req.coarse) lastPlan = null;
    status("error", data.error);
    return;
  }
  // The fine field can beat the coarse one (all its tiles cached).
  if (data.id < installedId || !flowState.active) return;
  installedId = data.id;
  const r = data.result;
  // A field missing tiles that failed to load is shown, but doesn't count as
  // covering its view, so the next move asks again.
  const complete = !req.coarse && !r.failed;
  if (!req.coarse && r.failed) lastPlan = null;
  const tileSize = demSource()?.tileSize ?? 512;
  flowState.field = { ...r, tileSize, scale: tileSize * 2 ** r.z, complete };
  for (const fn of fieldListeners) fn(flowState.field);
  if (req.coarse) {
    status("loading", `Coarse field ready, refining…`);
    return;
  }
  const notes = [
    r.fallback && `${r.fallback} from coarser tiles`,
    r.failed && `${r.failed} failed to load`,
  ].filter(Boolean);
  fieldSummary =
    `${r.w}×${r.h} cells at z${r.z} · ${r.tiles} tiles` +
    (notes.length ? ` (${notes.join(", ")})` : "") +
    ` · ${r.ms} ms`;
  status(r.failed ? "error" : "loaded", fieldSummary);
}

// Drop the field (the panel closed): nothing pending lands after this, and
// the worker goes, with its tile cache.
export function clearFlowField() {
  clearTimeout(timer);
  timer = null;
  epoch++;
  pending.clear();
  worker?.terminate();
  worker = null;
  lastPlan = null;
  flowState.field = null;
  status("idle", "Open to start");
}
