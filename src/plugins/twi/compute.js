// ====================================================================
// The per-catchment values: the catchments in view that haven't been
// computed at the current resolution, grouped into boxes ("jobs"), each a
// `twi` task (worker/twitask.js) on one of a few DEM workers (src/dem/).
// Results land in twiState.entries and IndexedDB (cache.js).
//
// A catchment is only computed once its whole outline is known: every
// divides tile in view loaded (each holds the piece of it inside the
// tile), the tiles at their own maxzoom (TWI_MIN_MAP_ZOOM: no generalised
// outlines), and its bounding box inside the screen's footprint on the
// ground (a quad when pitched), so no piece can be in a tile the map
// hasn't loaded. Panning brings the rest in; everything computed stays
// (and is saved), so "everywhere" is the union of the views visited.
//
// The task routes and fills each catchment on its own (twi.js), so a
// catchment's value doesn't depend on the box it was computed in; a job's
// box is just its catchments' bounds plus a few cells of padding. Jobs are
// at most TWI_JOB_SIDE² cells; one catchment bigger than that gets a box of
// its own up to TWI_JOB_MAX_CELLS, else it's skipped at this resolution.
//
// Terrain edits (dem/terrain.js) go with each job; an answer computed
// before the latest edit is dropped, catchments under an edit are
// recomputed after it, and none of those is saved.
// ====================================================================
import { map } from "../../state.js";
import { DIVIDE_FEATURE } from "../../config.js";
import { demSource, visibleBox } from "../../dem/source.js";
import { newDemWorker } from "../../dem/worker.js";
import { deltasFor, terrainEdits } from "../../dem/terrain.js";
import { twiState } from "./state.js";
import {
  TWI_MIN_MAP_ZOOM,
  TWI_MAX_VIEW_CELLS,
  TWI_JOB_SIDE,
  TWI_JOB_MAX_CELLS,
  TWI_JOB_PAD,
  TWI_MAX_WORKERS,
  TWI_JOB_TIMEOUT_MS,
} from "./constants.js";
import { loadCached, saveCached, clearCached } from "./cache.js";

const PLAN_DEBOUNCE_MS = 400;
// A catchment whose job failed this many times isn't asked for again (at
// this resolution, this session).
const MAX_FAILURES = 2;
// Workers that die (or never start) before the pool gives up.
const MAX_WORKER_DEATHS = 4;

let TASK = null; // worker/twitask.js, by URL (ctx.url, set in setup)
export const setTwiTask = (url) => void (TASK = url);
export const twiTask = () => TASK;

const statusListeners = new Set();
const changeListeners = new Set();

// fn({ kind: "loading" | "loaded" | "error" | "idle", text })
export function onTwiStatus(fn) {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}
function status(kind, text) {
  if (twiState.display !== "catchment") return; // the field reports instead
  for (const fn of statusListeners) fn({ kind, text });
}

// fn({ removed?: ids }) after entries were added or removed.
export function onTwiChange(fn) {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}
function changed(removed) {
  twiState.gen++;
  for (const fn of changeListeners) fn({ removed });
}

// ---- Resolution ------------------------------------------------------------

// The DEM zoom (of the source's own tiles) for the chosen resolution.
export function demZoom(dem) {
  const z = twiState.res + Math.round(Math.log2(512 / dem.tileSize));
  return Math.max(0, Math.min(dem.maxzoom, z));
}

// Metres per cell at latitude `lat` for a DEM zoom (default: the chosen
// resolution's).
export function cellMetres(lat, dem = demSource(), z = dem && demZoom(dem)) {
  if (!dem) return NaN;
  const world = dem.tileSize * 2 ** z;
  return (40075016.686 * Math.cos((lat * Math.PI) / 180)) / world;
}

// ---- Catchments in view ----------------------------------------------------

export const mercX = (lng) => (lng + 180) / 360;
export const mercY = (lat) => {
  const s = Math.sin((Math.max(-85.05113, Math.min(85.05113, lat)) * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};

// Every catchment in the loaded divides tiles (those meeting `box`, in
// Mercator [0, 1], if given): Map<id, { id, polys, x0, y0, x1, y1 }>,
// `polys` an array of pieces, each an array of rings as Float64Array
// [x, y, …] in Mercator [0, 1]; x0…y1 the bounds of them all.
export function loadedCatchments(box) {
  const out = new Map();
  const features = map.querySourceFeatures(DIVIDE_FEATURE.source, { sourceLayer: DIVIDE_FEATURE.sourceLayer });
  for (const f of features) {
    if (f.id == null || !f.geometry) continue;
    const g = f.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : null;
    if (!polys) continue;
    let c = out.get(f.id);
    if (!c) out.set(f.id, (c = { id: f.id, polys: [], x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }));
    for (const poly of polys) {
      const rings = [];
      for (const ring of poly) {
        if (ring.length < 3) continue;
        const r = new Float64Array(ring.length * 2);
        for (let k = 0; k < ring.length; k++) {
          const x = mercX(ring[k][0]);
          const y = mercY(ring[k][1]);
          r[2 * k] = x;
          r[2 * k + 1] = y;
          if (x < c.x0) c.x0 = x;
          if (x > c.x1) c.x1 = x;
          if (y < c.y0) c.y0 = y;
          if (y > c.y1) c.y1 = y;
        }
        rings.push(r);
      }
      if (rings.length) c.polys.push(rings);
    }
  }
  if (box) {
    for (const [id, c] of out) {
      if (!c.polys.length || c.x1 < box.x0 || c.x0 > box.x1 || c.y1 < box.y0 || c.y0 > box.y1) out.delete(id);
    }
  }
  return out;
}

// The screen's footprint on the ground: its four corners in Mercator, in
// order, or null if a corner is past the horizon. (visibleBox() is the
// bounding box of this, which, pitched, reaches off screen at the near
// corners, where no tiles may have loaded.)
function screenQuad() {
  const canvas = map.getCanvas();
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  const quad = [];
  for (const [x, y] of [[0, 0], [W, 0], [W, H], [0, H]]) {
    const ll = map.unproject([x, y]);
    if (!ll || !Number.isFinite(ll.lat)) return null;
    quad.push([mercX(ll.lng), mercY(ll.lat)]);
  }
  return quad;
}

// Is every corner of the box inside the convex quad (either winding)?
function boxInQuad(c, quad) {
  let sign = 0;
  for (const [px, py] of [[c.x0, c.y0], [c.x1, c.y0], [c.x1, c.y1], [c.x0, c.y1]]) {
    for (let k = 0; k < 4; k++) {
      const [ax, ay] = quad[k];
      const [bx, by] = quad[(k + 1) % 4];
      const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
      if (cross === 0) continue;
      const s = Math.sign(cross);
      if (!sign) sign = s;
      else if (s !== sign) return false;
    }
  }
  return true;
}

const inside = (c, b) => c.x0 >= b.x0 && c.x1 <= b.x1 && c.y0 >= b.y0 && c.y1 <= b.y1;

// ---- Jobs ------------------------------------------------------------------

// Group catchments (bounds in global cells at the job zoom: cx0…cy1) into
// boxes. Sorted into bands of TWI_JOB_SIDE rows, then by x, each job takes
// the first left and every other that fits in a TWI_JOB_SIDE square from
// its corner.
function planJobs(list, z) {
  const S = TWI_JOB_SIDE;
  const P = TWI_JOB_PAD;
  list.sort((a, b) => Math.floor(a.cy0 / S) - Math.floor(b.cy0 / S) || a.cx0 - b.cx0);
  const jobs = [];
  const tooBig = [];
  const taken = new Uint8Array(list.length);
  for (let i = 0; i < list.length; i++) {
    if (taken[i]) continue;
    taken[i] = 1;
    const seed = list[i];
    const sw = seed.cx1 - seed.cx0 + 2 * P;
    const sh = seed.cy1 - seed.cy0 + 2 * P;
    const members = [seed];
    if (sw > S || sh > S) {
      if (sw * sh > TWI_JOB_MAX_CELLS) {
        tooBig.push(seed);
        continue;
      }
    } else {
      const bx0 = seed.cx0 - P;
      const by0 = seed.cy0 - P;
      const bx1 = bx0 + S - P;
      const by1 = by0 + S - P;
      for (let j = i + 1; j < list.length; j++) {
        if (taken[j]) continue;
        const c = list[j];
        // Sorted by band: past the band holding the box's bottom, nothing more fits.
        if (Math.floor(c.cy0 / S) > Math.floor(by1 / S)) break;
        if (c.cx0 - P >= bx0 && c.cy0 - P >= by0 && c.cx1 <= bx1 && c.cy1 <= by1) {
          taken[j] = 1;
          members.push(c);
        }
      }
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of members) {
      x0 = Math.min(x0, c.cx0);
      y0 = Math.min(y0, c.cy0);
      x1 = Math.max(x1, c.cx1);
      y1 = Math.max(y1, c.cy1);
    }
    const gx0 = Math.floor(x0) - P;
    const gy0 = Math.floor(y0) - P;
    jobs.push({ z, x0: gx0, y0: gy0, w: Math.ceil(x1) + P - gx0, h: Math.ceil(y1) + P - gy0, members });
  }
  return { jobs, tooBig };
}

// Catchments packed for a task, in cells of a box at origin (x0, y0) of a
// `world`-cell world: { ids, polyCatch, polyRings, ringStart, coords }.
export function packCatchments(members, world, x0, y0) {
  const K = members.length;
  const ids = new Float64Array(K);
  let nPolys = 0, nRings = 0, nPts = 0;
  for (const c of members) {
    nPolys += c.polys.length;
    for (const rings of c.polys) {
      nRings += rings.length;
      for (const r of rings) nPts += r.length / 2;
    }
  }
  const polyCatch = new Int32Array(nPolys);
  const polyRings = new Int32Array(nPolys + 1);
  const ringStart = new Int32Array(nRings + 1);
  const coords = new Float64Array(nPts * 2);
  let p = 0, r = 0, k = 0;
  members.forEach((c, ci) => {
    ids[ci] = c.id;
    for (const rings of c.polys) {
      polyCatch[p] = ci;
      polyRings[p++] = r;
      for (const ring of rings) {
        ringStart[r++] = k;
        for (let q = 0; q < ring.length; q += 2) {
          coords[2 * k] = ring[q] * world - x0;
          coords[2 * k + 1] = ring[q + 1] * world - y0;
          k++;
        }
      }
    }
  });
  polyRings[p] = r;
  ringStart[r] = k;
  return { ids, polyCatch, polyRings, ringStart, coords };
}

export const packedTransfers = (p) => [p.ids.buffer, p.polyCatch.buffer, p.polyRings.buffer, p.ringStart.buffer, p.coords.buffer];

// Is a Mercator box under a terrain edit? (deltasFor at `world` cells.)
const underEdit = (world, x0, y0, x1, y1) =>
  deltasFor(world, x0 * world, y0 * world, (x1 - x0) * world + 1, (y1 - y0) * world + 1).length > 0;

// ---- Workers ---------------------------------------------------------------

let pool = []; // { worker, job, epoch, timer }
let queue = []; // jobs not yet sent
const inflight = new Set(); // catchment ids queued or running
const failures = new Map(); // id -> failed jobs at this resolution
let tooBigIds = new Set();
let progress = { done: 0, total: 0, failedTiles: 0, failedJobs: 0, ms: 0 };
let session = 0; // moves on with every stop / resolution change
let deaths = 0;

function poolSize() {
  const cores = navigator.hardwareConcurrency || 4;
  return Math.max(1, Math.min(TWI_MAX_WORKERS, Math.floor(cores / 2)));
}

function ensurePool() {
  if (deaths >= MAX_WORKER_DEATHS) return;
  while (pool.length < poolSize()) {
    const slot = { worker: newDemWorker(), job: null, epoch: 0, timer: null };
    slot.worker.onmessage = (e) => onMessage(slot, e.data);
    slot.worker.onerror = (e) => {
      e.preventDefault?.();
      killSlot(slot, e.message || "TWI worker failed");
    };
    pool.push(slot);
  }
}

// A worker died (or never started, or stopped answering): it goes, its job
// counts as failed, and a new one takes its place (up to a point).
function killSlot(slot, why) {
  clearTimeout(slot.timer);
  slot.worker.terminate();
  pool = pool.filter((s) => s !== slot);
  const job = slot.job;
  slot.job = null;
  if (job?.session === session) {
    jobFailed(job);
    progress.lastError = why;
  }
  if (++deaths >= MAX_WORKER_DEATHS) {
    queue = [];
    inflight.clear();
    status("error", `${why}. The wetness index workers keep failing; hide and show the layer to retry.`);
    return;
  }
  ensurePool();
  dispatch();
  retryIfDone();
}

function dispatch() {
  if (!twiState.active || twiState.display !== "catchment") return;
  const dem = demSource();
  if (!dem) return;
  for (const slot of pool) {
    if (slot.job || !queue.length) continue;
    const job = queue.shift();
    slot.job = job;
    slot.epoch++;
    const world = dem.tileSize * 2 ** job.z;
    const packed = packCatchments(job.members, world, job.x0, job.y0);
    job.session = session;
    job.world = world;
    job.editVersion = terrainEdits().edits;
    clearTimeout(slot.timer);
    slot.timer = setTimeout(() => killSlot(slot, "A wetness index job timed out"), TWI_JOB_TIMEOUT_MS);
    slot.worker.postMessage(
      {
        type: "task", module: TASK, task: "twi", epoch: slot.epoch, id: slot.epoch,
        z: job.z, x0: job.x0, y0: job.y0, w: job.w, h: job.h,
        url: dem.url, encoding: dem.encoding, tileSize: dem.tileSize,
        deltas: deltasFor(world, job.x0, job.y0, job.w, job.h),
        ...packed,
      },
      packedTransfers(packed),
    );
  }
  reportProgress();
}

function jobFailed(job) {
  for (const c of job.members) {
    inflight.delete(c.id);
    failures.set(c.id, (failures.get(c.id) ?? 0) + 1);
  }
  progress.done++;
  progress.failedJobs++;
}

// A round that ended with failures is planned again at once, not at the
// next move: wanted() gives each catchment MAX_FAILURES tries, so this ends.
function retryIfDone() {
  if (!progress.failedTiles && !progress.failedJobs) return;
  if (queue.length || pool.some((s) => s.job?.session === session)) return;
  scheduleTwiPlan();
}

function onMessage(slot, data) {
  const job = slot.job;
  if (!job || data.epoch !== slot.epoch) return;
  clearTimeout(slot.timer);
  slot.job = null;
  if (job.session !== session) {
    dispatch();
    return;
  }
  if (data.type === "error") {
    jobFailed(job);
    progress.lastError = data.error;
    dispatch();
    retryIfDone();
    return;
  }
  progress.done++;
  if (terrainEdits().edits !== job.editVersion) {
    // The terrain changed while it ran: ask again over the new ground.
    for (const c of job.members) inflight.delete(c.id);
    scheduleTwiPlan();
    dispatch();
    return;
  }
  const r = data.result;
  progress.ms += r.ms;
  const save = [];
  if (r.failed) progress.failedTiles += r.failed;
  job.members.forEach((c, i) => {
    inflight.delete(c.id);
    // Some tiles didn't load: shown, but asked for again (MAX_FAILURES).
    if (r.failed) failures.set(c.id, (failures.get(c.id) ?? 0) + 1);
    const rec = {
      cells: r.cells[i],
      mean: r.mean[i],
      std: r.std[i],
      p10: r.p10[i],
      p50: r.p50[i],
      p90: r.p90[i],
      bbox: [c.x0, c.y0, c.x1, c.y1],
    };
    const edited = underEdit(job.world, c.x0, c.y0, c.x1, c.y1);
    twiState.entries.set(c.id, { ...rec, edited, partial: !!r.failed, z: r.z });
    if (!edited && !r.failed && rec.cells) save.push([c.id, rec]);
  });
  saveCached(twiState.res, save);
  changed();
  dispatch();
  retryIfDone();
}

function reportProgress() {
  const busy = pool.some((s) => s.job?.session === session);
  const n = twiState.entries.size.toLocaleString();
  if (busy || queue.length) {
    status("loading", `Computing box ${Math.min(progress.done + 1, progress.total)} of ${progress.total}… · ${n} catchments`);
    return;
  }
  if (!progress.total) return;
  const notes = [];
  if (progress.failedJobs) notes.push(`${progress.failedJobs} boxes failed${progress.lastError ? `: ${progress.lastError}` : ""}`);
  if (progress.failedTiles) notes.push(`${progress.failedTiles} DEM tiles failed to load`);
  if (tooBigIds.size) notes.push(`${tooBigIds.size} too big at this resolution`);
  status(
    progress.failedTiles || progress.failedJobs ? "error" : "loaded",
    `${n} catchments · last view ${progress.total} boxes in ${(progress.ms / 1000).toFixed(1)} s of worker time` +
      (notes.length ? ` (${notes.join(", ")})` : ""),
  );
}

// ---- Planning --------------------------------------------------------------

let planTimer = null;
let loadedRes = null; // the resolution whose saved values are in entries
let loadingRes = null;

export function scheduleTwiPlan() {
  if (!twiState.active || twiState.display !== "catchment") return;
  clearTimeout(planTimer);
  planTimer = setTimeout(planView, PLAN_DEBOUNCE_MS);
}

// Wanted at this resolution: not computed (or only partially, with tries
// left), not on its way, not too big, not given up on.
function wanted(id) {
  const failed = failures.get(id) ?? 0;
  if (failed >= MAX_FAILURES || inflight.has(id) || tooBigIds.has(id)) return false;
  const e = twiState.entries.get(id);
  return !e || e.partial;
}

function planView() {
  planTimer = null;
  if (!twiState.active || twiState.display !== "catchment") return;
  const dem = demSource();
  if (!dem) {
    map.once("idle", scheduleTwiPlan);
    return;
  }
  if (loadedRes !== twiState.res) {
    loadSaved();
    return;
  }
  // The workers kept dying: killSlot's message stays until a restart.
  if (deaths >= MAX_WORKER_DEATHS) return;
  const n = twiState.entries.size.toLocaleString();
  if (map.getZoom() < TWI_MIN_MAP_ZOOM) {
    queue = [];
    status("idle", `Zoom in to z${TWI_MIN_MAP_ZOOM}+ to compute more · ${n} catchments computed`);
    return;
  }
  const boxes = visibleBox();
  const quad = screenQuad();
  if (!boxes || !quad) {
    map.once("idle", scheduleTwiPlan);
    return;
  }
  const z = demZoom(dem);
  const world = dem.tileSize * 2 ** z;
  const b = boxes.inner;
  const viewCells = (b.x1 - b.x0) * (b.y1 - b.y0) * world * world;
  if (viewCells > TWI_MAX_VIEW_CELLS) {
    queue = [];
    status(
      "idle",
      `This view is ${Math.round(viewCells / 1e6)}M cells at this resolution: zoom in or choose a coarser one · ${n} catchments computed`,
    );
    return;
  }
  // Until every divides tile in view has loaded, an outline may be missing
  // a piece; the tiles landing replan.
  if (!map.isSourceLoaded(DIVIDE_FEATURE.source)) {
    status("loading", "Waiting for the catchment tiles…");
    return;
  }
  // Only what's running is in flight: jobs queued by an earlier plan and
  // not sent yet are planned again from scratch.
  inflight.clear();
  for (const slot of pool) if (slot.job?.session === session) for (const c of slot.job.members) inflight.add(c.id);
  const list = [];
  for (const c of loadedCatchments(b).values()) {
    if (!wanted(c.id) || !inside(c, b) || !boxInQuad(c, quad)) continue;
    c.cx0 = c.x0 * world;
    c.cy0 = c.y0 * world;
    c.cx1 = c.x1 * world;
    c.cy1 = c.y1 * world;
    list.push(c);
  }
  const { jobs, tooBig } = planJobs(list, z);
  for (const c of tooBig) tooBigIds.add(c.id);
  // Nearest the view's centre first.
  const mx = ((b.x0 + b.x1) / 2) * world;
  const my = ((b.y0 + b.y1) / 2) * world;
  const d2 = (j) => (j.x0 + j.w / 2 - mx) ** 2 + (j.y0 + j.h / 2 - my) ** 2;
  jobs.sort((p, q) => d2(p) - d2(q));
  queue = jobs;
  for (const j of jobs) for (const c of j.members) inflight.add(c.id);
  if (!jobs.length) {
    if (!pool.some((s) => s.job?.session === session)) {
      if (progress.total) reportProgress();
      else status("loaded", `${n} catchments computed`);
    }
    return;
  }
  progress = {
    done: 0,
    total: jobs.length + pool.filter((s) => s.job?.session === session).length,
    failedTiles: 0,
    failedJobs: 0,
    ms: 0,
  };
  ensurePool();
  dispatch();
}

// The saved values at the current resolution, before anything is computed.
async function loadSaved() {
  const res = twiState.res;
  if (loadingRes === res) return;
  loadingRes = res;
  status("loading", "Reading saved values…");
  let saved = new Map();
  try {
    saved = await loadCached(res);
  } catch (err) {
    console.warn("TWI cache: couldn't read", err);
  } finally {
    if (loadingRes === res) loadingRes = null;
  }
  if (twiState.res !== res || loadedRes === res) return;
  // A saved value is from the unedited ground: one under an edit now is
  // left out, to be computed (unsaved) over the edit. It stays saved for
  // when the edit is reset.
  const dem = demSource();
  const world = dem ? dem.tileSize * 2 ** demZoom(dem) : 0;
  const edits = terrainEdits().tiles > 0;
  for (const [id, rec] of saved) {
    if (twiState.entries.has(id)) continue;
    if (edits && world && underEdit(world, ...rec.bbox)) continue;
    twiState.entries.set(id, { ...rec, edited: false, z: null });
  }
  loadedRes = res;
  if (saved.size) changed();
  scheduleTwiPlan();
}

// ---- Lifecycle -------------------------------------------------------------

function terminatePool() {
  for (const slot of pool) {
    clearTimeout(slot.timer);
    slot.worker.terminate();
  }
  pool = [];
}

export function startTwi() {
  deaths = 0;
  scheduleTwiPlan();
}

// Stop computing (the layer was hidden, or another display chosen): the
// workers go, what's computed stays.
export function stopTwi() {
  clearTimeout(planTimer);
  planTimer = null;
  session++;
  queue = [];
  inflight.clear();
  terminatePool();
  progress = { done: 0, total: 0, failedTiles: 0, failedJobs: 0, ms: 0 };
}

// Drop the results in memory (a resolution change, or Clear): the next plan
// reads what's saved for the new resolution.
function dropEntries() {
  stopTwi();
  failures.clear();
  tooBigIds = new Set();
  const removed = [...twiState.entries.keys()];
  twiState.entries = new Map();
  loadedRes = null;
  loadingRes = null;
  changed(removed);
}

export function setTwiResolution(res) {
  if (res === twiState.res) return;
  twiState.res = res;
  dropEntries();
  scheduleTwiPlan();
}

// Forget everything, saved values too.
export async function clearTwi() {
  await clearCached();
  dropEntries();
  scheduleTwiPlan();
}

// The terrain was edited (or reset): catchments under an edit, or computed
// over one, are recomputed.
export function terrainChanged() {
  const dem = demSource();
  if (!dem) return;
  const world = dem.tileSize * 2 ** demZoom(dem);
  const removed = [];
  for (const [id, e] of twiState.entries) {
    if (e.edited || underEdit(world, ...e.bbox)) removed.push(id);
  }
  if (!removed.length) return;
  for (const id of removed) {
    twiState.entries.delete(id);
    failures.delete(id);
  }
  changed(removed);
  scheduleTwiPlan();
}
