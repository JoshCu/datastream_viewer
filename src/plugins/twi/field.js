// ====================================================================
// The view field, for the zones and per-cell displays: one DEM mosaic over
// the view (plus a margin) at a zoom tied to the map's (twiState.detail
// below it, so a cell is ~2 css px by default), stepped down until it fits
// TWI_FIELD_MAX_CELLS, as the flow particles' field is. A `field` task
// (worker/twitask.js) on a DEM worker of its own computes every cell's
// TWI, all the land routed as one, and for the zones each cell's place in
// its own catchment. It's rebuilt for the view after each move.
//
// So it works at any zoom, as an approximation: zoomed out, the cells are
// the coarser DEM tiles' (resampled), and TWI grows with cell size (more
// area per cell, gentler slopes). Quantile bins adapt to that; a fixed
// range doesn't. Upslope area stops at the field's edge.
//
// The zones need the catchments: the loaded divides tiles' outlines over
// the field, rasterized in the task (from TWI_ZONES_MIN_ZOOM, and only once
// the tiles in view have loaded). A catchment cut by the field's edge is
// binned by the part inside it.
// ====================================================================
import { map } from "../../state.js";
import { DIVIDE_FEATURE } from "../../config.js";
import { demSource, visibleBox, boxAt } from "../../dem/source.js";
import { newDemWorker } from "../../dem/worker.js";
import { deltasFor } from "../../dem/terrain.js";
import { twiState } from "./state.js";
import { TWI_FIELD_MAX_CELLS, TWI_ZONES_MIN_ZOOM } from "./constants.js";
import { loadedCatchments, packCatchments, packedTransfers, twiTask } from "./compute.js";

const DEBOUNCE_MS = 300;
// Values kept (sorted) for the per-cell bins' quantiles.
const SAMPLE_MAX = 200_000;

let worker = null;
let epoch = 0;
let nextId = 0;
let pending = null; // { id, plan }
let timer = null;
let lastPlan = null; // the plan last sent, while it's worth waiting for
let waitingForTiles = false;
let rebuildAfter = false;
let retryOnIdle = false; // a refresh is waiting for the map's next idle
let retryForce = false;
const fieldListeners = new Set();
const statusListeners = new Set();

export const fieldActive = () => twiState.active && twiState.display !== "catchment";

// fn(field) when a field lands (or null when it's dropped).
export function onTwiField(fn) {
  fieldListeners.add(fn);
  return () => fieldListeners.delete(fn);
}
// fn({ kind, text })
export function onTwiFieldStatus(fn) {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}
function status(kind, text) {
  if (!fieldActive()) return;
  for (const fn of statusListeners) fn({ kind, text });
}
function landed(field) {
  for (const fn of fieldListeners) fn(field);
}

function getWorker() {
  if (worker) return worker;
  worker = newDemWorker();
  worker.onmessage = onMessage;
  worker.onerror = (e) => {
    e.preventDefault?.();
    pending = null;
    lastPlan = null;
    status("error", e.message || "Wetness index worker failed");
  };
  return worker;
}

// The zoom a field for the current view starts at.
export function twiFieldZoom(dem) {
  const z = Math.round(map.getZoom() + Math.log2(512 / dem.tileSize)) + twiState.detail;
  return Math.max(0, Math.min(dem.maxzoom, z));
}

function plan(dem, box) {
  for (let z = twiFieldZoom(dem); ; z--) {
    const p = boxAt(box, z, dem.tileSize);
    if (p.w * p.h <= TWI_FIELD_MAX_CELLS || z === 0) return p;
  }
}

const covers = (f, p) =>
  f && f.z === p.z && f.x0 <= p.x0 && f.y0 <= p.y0 && f.x0 + f.w >= p.x0 + p.w && f.y0 + f.h >= p.y0 + p.h;

// The zones' catchments over plan p (null: not yet; [] for the cells).
function catchmentsFor(p, world) {
  if (twiState.display !== "zones") return [];
  if (!map.isSourceLoaded(DIVIDE_FEATURE.source)) return null;
  const box = { x0: p.x0 / world, y0: p.y0 / world, x1: (p.x0 + p.w) / world, y1: (p.y0 + p.h) / world };
  return [...loadedCatchments(box).values()];
}

function send(dem, p) {
  const world = dem.tileSize * 2 ** p.z;
  const members = catchmentsFor(p, world);
  if (!members) {
    waitingForTiles = true;
    status("loading", "Waiting for the catchment tiles…");
    return;
  }
  waitingForTiles = false;
  const packed = packCatchments(members, world, p.x0, p.y0);
  const id = nextId++;
  pending = { id, plan: p, zones: twiState.display === "zones" };
  lastPlan = p;
  rebuildAfter = false;
  status("loading", `Computing ${(p.w * p.h / 1e6).toFixed(1)}M cells at z${p.z}${members.length ? ` over ${members.length.toLocaleString()} catchments` : ""}…`);
  getWorker().postMessage(
    {
      type: "task", module: twiTask(), task: "field", epoch, id, ...p,
      url: dem.url, encoding: dem.encoding, tileSize: dem.tileSize,
      deltas: deltasFor(world, p.x0, p.y0, p.w, p.h),
      ...packed,
    },
    packedTransfers(packed),
  );
}

// Build a field for the current view if the one we have (or have asked
// for) doesn't cover it. `force` rebuilds regardless (a setting changed,
// the terrain was edited).
export function refreshTwiField(force = false) {
  clearTimeout(timer);
  timer = null;
  if (!fieldActive()) return;
  if (twiState.display === "zones" && map.getZoom() < TWI_ZONES_MIN_ZOOM) {
    cancel();
    lastPlan = null;
    landed((twiState.field = null));
    status("idle", `Zoom in to z${TWI_ZONES_MIN_ZOOM}+ for zones within the catchments (or show per-cell values)`);
    return;
  }
  const dem = demSource();
  const boxes = dem && visibleBox();
  if (!boxes) {
    retryForce ||= force;
    if (!retryOnIdle) {
      retryOnIdle = true;
      map.once("idle", () => {
        retryOnIdle = false;
        const f = retryForce;
        retryForce = false;
        refreshTwiField(f);
      });
    }
    return;
  }
  const p = plan(dem, boxes.outer);
  const onScreen = boxAt(boxes.inner, p.z, dem.tileSize);
  const field = twiState.field;
  const same = (f) => f && f.zones === (twiState.display === "zones");
  if (!force && !waitingForTiles) {
    if (same(field) && field.complete && covers(field, onScreen)) {
      if (pending) cancel(field.summary);
      return;
    }
    if (pending && pending.zones === (twiState.display === "zones") && covers(lastPlan, onScreen)) return;
  }
  if (pending) {
    if (force && covers(pending.plan, onScreen)) {
      rebuildAfter = true; // e.g. an edit while computing: once it lands
      return;
    }
    cancel();
  }
  send(dem, p);
}

export function scheduleTwiField() {
  if (!fieldActive()) return;
  clearTimeout(timer);
  timer = setTimeout(refreshTwiField, DEBOUNCE_MS);
}

// A divides tile landed: if the zones were waiting for the tiles, try now.
export function twiFieldTileLoaded() {
  if (fieldActive() && waitingForTiles) scheduleTwiField();
}

function cancel(summary) {
  epoch++;
  pending = null;
  worker?.postMessage({ type: "cancel", epoch });
  if (summary) status("loaded", summary);
}

// Sorted finite values, every k-th cell, for the per-cell bins.
function sampleOf(twi) {
  let n = 0;
  for (let i = 0; i < twi.length; i++) if (twi[i] === twi[i]) n++;
  const step = Math.max(1, Math.ceil(n / SAMPLE_MAX));
  const out = new Float32Array(Math.ceil(n / step));
  let k = 0;
  let seen = 0;
  for (let i = 0; i < twi.length; i++) {
    if (twi[i] !== twi[i]) continue;
    if (seen++ % step === 0 && k < out.length) out[k++] = twi[i];
  }
  return out.subarray(0, k).sort();
}

function onMessage({ data }) {
  if (data.epoch !== epoch || !pending || data.id !== pending.id) return;
  const req = pending;
  pending = null;
  if (data.type === "error") {
    lastPlan = null;
    status("error", data.error);
    return;
  }
  if (!fieldActive()) return;
  const r = data.result;
  const notes = [
    r.fallback && `${r.fallback} from coarser tiles`,
    r.failed && `${r.failed} failed to load`,
  ].filter(Boolean);
  const summary =
    `${r.w}×${r.h} cells at z${r.z}` +
    (r.ids.length ? ` · ${r.ids.length.toLocaleString()} catchments` : req.zones ? " · no catchments here: per-cell bins" : "") +
    (notes.length ? ` (${notes.join(", ")})` : "") +
    ` · ${r.ms} ms`;
  if (r.failed) lastPlan = null; // the next move asks again
  twiState.field = {
    ...r,
    tileSize: demSource()?.tileSize ?? 512,
    // Asked for as zones, but the display may have gone to cells meanwhile.
    zones: req.zones && twiState.display === "zones",
    sample: sampleOf(r.twi),
    complete: !r.failed,
    summary,
  };
  landed(twiState.field);
  status(r.failed ? "error" : "loaded", summary);
  if (rebuildAfter) queueMicrotask(() => refreshTwiField(true));
}

// Drop the field (hidden, or the per-catchment display chosen): the worker
// goes, with its tile cache.
export function stopTwiField() {
  clearTimeout(timer);
  timer = null;
  epoch++;
  pending = null;
  waitingForTiles = false;
  rebuildAfter = false;
  worker?.terminate();
  worker = null;
  lastPlan = null;
  twiState.field = null;
  landed(null);
}
