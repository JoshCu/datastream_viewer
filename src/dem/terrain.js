// ====================================================================
// The map's DEM tiles as served: terrain edits (elevation deltas from
// erosion and the terrain brushes) and, while "Buildings in the terrain"
// is on (buildings.js), the basemap's buildings, shown by the map's 3D
// terrain and hillshade and routed by the flow field and flood's HAND.
//
// Edits are kept per DEM tile at the zoom they were made at (the flow
// field's), as metres to add (dem/deltas.js). Edits at other
// zooms are resampled and summed, so an area edited at z12 and again at z14
// shows both at either zoom. Building heights are never an edit: they're
// rasterized onto each tile as it's served (footprints.js), from the
// footprints in the loaded building tiles at that moment.
//
// The map: at the first edit, or when buildings go into the terrain, the
// raster-dem sources (DEM_EDIT_SOURCES) are switched to the
// `flowdem://<source>/{z}/{x}/{y}` protocol. A tile with no edits and no
// buildings over it is the source's own bytes, fetched as MapLibre would;
// any other comes from a DEM worker (dem.worker.js: decoded, edited,
// buildings added, re-encoded). Only tiles whose cells are fine enough
// (buildings.js's BUILDING_MAX_CELL_M) get buildings.
//
// Refreshing: every served tile is remembered with the version it was
// served at. An edit batch, or a building tile landing (they load after
// the DEM's, and change as the view moves), takes a new version over its
// box; the tiles MapLibre has there that were served before it are then
// reloaded (map.refreshTiles). That only reloads tiles in view, so tiles
// cached out of view are refreshed when the map stops moving over them
// again (only the served tiles near the view are checked). Building tiles
// below the buildings' minzoom carry none and are ignored. Turning
// buildings on or off reloads every tile (setTiles).
//
// Mosaics: every DEM task request carries deltasFor() its box
// (plugins/flow/field.js, plugins/flood/fim.js) and buildingsFor() it; the
// callers that edit ask the flow field to rebuild (the flow plugin's
// rebuildField).
// ====================================================================
import { map } from "../state.js";
import { DEM_EDIT_SOURCES } from "../config.js";
import { deltaOverlaps } from "./deltas.js";
import { newDemWorker } from "./worker.js";
import {
  buildingsInTerrain,
  onBuildingsInTerrain,
  buildingsResolve,
  buildingSource,
  buildingTilesReady,
  buildingTransfers,
  packBuildings,
  queryBuildings,
  setupBasemapBuildings,
} from "./buildings.js";
// maplibregl is a global provided by the CDN <script> in index.html.

const PROTOCOL = "flowdem";
// Edits and building tiles are batched into one tile refresh at most this
// often.
const REFRESH_MS = 150;
// A DEM tile that would take buildings waits at most this long for the
// building tiles in view, so it's mostly served once, with them.
const BUILDING_WAIT_MS = 1000;
// Building tiles remembered for refreshing (the oldest are forgotten; by
// then the tiles they touched have been re-served).
const MAX_BUILDING_MARKS = 2048;
// Served tiles remembered for refreshing (the oldest served are forgotten;
// MapLibre's own tile caches are far smaller, so they're long gone).
const MAX_SERVED = 4096;

const tiles = new Map(); // "z/tx/ty" -> { key, scale, x0, y0, size, d, version, box }
let version = 0;
let editCount = 0; // bumped by edits and resets only, not building tiles
let originals = null; // sourceId -> { url, encoding, tileSize }, from the first install on
let installed = false; // the sources are on the protocol
let generation = 0; // in the protocol URL, so setTiles always reloads
const served = new Map(); // "source/z/x/y" -> version it was served at
// Building tiles that landed while buildings are in the terrain:
// "z/x/y" -> { box, version }.
const buildingMarks = new Map();
let buildingList = null; // queryBuildings(), until the next building tile lands
let worker = null;
let nextId = 0;
const requests = new Map(); // id -> { resolve, reject }
let dirtyBox = null; // Mercator box of changes not yet refreshed
let refreshTimer = null;
const listeners = new Set();

export function onTerrainChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// { tiles, version, edits }: how much is edited. `version` also moves as
// building tiles land; `edits` only with an edit or a reset.
export function terrainEdits() {
  return { tiles: tiles.size, version, edits: editCount };
}

// The source's own tile template, once the map has been switched to the
// protocol (so DEM tasks keep fetching the originals).
export function demTemplate(sourceId) {
  return installed ? originals[sourceId].url : null;
}

// The edits over [x0, x0+w) × [y0, y0+h) at world size `scale` (pixels).
export function deltasFor(scale, x0, y0, w, h) {
  const out = [];
  for (const t of tiles.values()) {
    if (deltaOverlaps(t, scale, x0, y0, w, h)) {
      out.push({ scale: t.scale, x0: t.x0, y0: t.y0, size: t.size, d: t.d });
    }
  }
  return out;
}

const tileBox = (z, x, y) => {
  const n = 2 ** z;
  return { x0: x / n, y0: y / n, x1: (x + 1) / n, y1: (y + 1) / n };
};
const boxesMeet = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
const union = (a, b) =>
  a ? { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) } : b;

// Add `grid` (metres, w × h global pixels from x0, y0 at zoom z, of
// tileSize tiles) to the edits. False if it was all zero.
export function addTerrainDelta(z, tileSize, x0, y0, w, h, grid) {
  const T = tileSize;
  const changed = [];
  const v = ++version;
  editCount++;
  for (let ty = Math.floor(y0 / T); ty <= Math.floor((y0 + h - 1) / T); ty++) {
    for (let tx = Math.floor(x0 / T); tx <= Math.floor((x0 + w - 1) / T); tx++) {
      const ax = Math.max(x0, tx * T), bx = Math.min(x0 + w, (tx + 1) * T);
      const ay = Math.max(y0, ty * T), by = Math.min(y0 + h, (ty + 1) * T);
      const key = `${z}/${tx}/${ty}`;
      let t = tiles.get(key);
      let any = false;
      for (let Y = ay; Y < by && !any; Y++) {
        for (let o = (Y - y0) * w + ax - x0, e = o + bx - ax; o < e; o++) {
          if (grid[o]) {
            any = true;
            break;
          }
        }
      }
      if (!any) continue;
      if (!t) {
        t = { key, scale: T * 2 ** z, x0: tx * T, y0: ty * T, size: T, d: new Float32Array(T * T), box: tileBox(z, tx, ty) };
        tiles.set(key, t);
      }
      for (let Y = ay; Y < by; Y++) {
        const src = (Y - y0) * w - x0;
        const dst = (Y - ty * T) * T - tx * T;
        for (let X = ax; X < bx; X++) t.d[dst + X] += grid[src + X];
      }
      t.version = v;
      changed.push(t);
      dirtyBox = union(dirtyBox, t.box);
    }
  }
  if (!changed.length) return false;
  // Installing sends every edit and reloads every tile itself.
  if (installed) {
    sendDeltas(changed);
    scheduleRefresh();
  } else {
    install();
  }
  for (const fn of listeners) fn();
  return true;
}

// To the tile worker; posting copies them, so the store keeps adding
// into its own.
function sendDeltas(list) {
  getWorker().postMessage({
    type: "deltas",
    deltas: list.map((t) => ({ key: t.key, scale: t.scale, x0: t.x0, y0: t.y0, size: t.size, d: t.d })),
  });
}

// Drop every edit. The map goes back to the sources' own tiles, unless
// buildings are in the terrain, which keeps it on the protocol.
export function resetTerrain() {
  tiles.clear();
  version++;
  editCount++;
  dirtyBox = null;
  clearTimeout(refreshTimer);
  refreshTimer = null;
  worker?.postMessage({ type: "clear" });
  if (installed) {
    if (buildingsInTerrain()) reloadAll();
    else uninstall();
  }
  for (const fn of listeners) fn();
}

// ---- The map's tiles ----------------------------------------------------

function getWorker() {
  if (worker) return worker;
  worker = newDemWorker();
  worker.onmessage = ({ data }) => {
    const r = requests.get(data.id);
    if (!r) return;
    requests.delete(data.id);
    if (data.data) r.resolve(data.data);
    else r.reject(httpError(data.status ?? 500, data.error ?? "Edited DEM tile failed"));
  };
  return worker;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// Does tile z/x/y of a tileSize source get buildings now?
const tileTakesBuildings = (z, y, tileSize) =>
  buildingsInTerrain() && buildingsResolve({ z, y0: y * tileSize, h: tileSize }, tileSize);

// The version of the newest change over tile z/x/y of `sourceId` (0 for
// none): the edit tiles `edits`, and while it takes buildings, the
// building tiles `marks` that landed (both { box, version } lists, already
// cut down to the area being checked).
function tileVersion(sourceId, z, x, y, edits, marks) {
  const box = tileBox(z, x, y);
  let v = 0;
  for (const t of edits) if (t.version > v && boxesMeet(t.box, box)) v = t.version;
  if (marks.length && tileTakesBuildings(z, y, originals[sourceId].tileSize)) {
    for (const m of marks) if (m.version > v && boxesMeet(m.box, box)) v = m.version;
  }
  return v;
}

// Is any edit over tile z/x/y?
function edited(z, x, y) {
  const box = tileBox(z, x, y);
  for (const t of tiles.values()) if (boxesMeet(t.box, box)) return true;
  return false;
}

function abortError() {
  const err = new Error("Aborted");
  err.name = "AbortError";
  return err;
}

async function loadTile(params, abort) {
  const m = /^flowdem:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
  const [, id, zs, xs, ys] = m;
  const z = +zs, x = +xs, y = +ys;
  const src = originals[id];
  const T = src.tileSize;
  const url = src.url.replace("{z}", z).replace("{x}", x).replace("{y}", y);
  const withBuildings = tileTakesBuildings(z, y, T);
  // The building tiles in view usually land just after the DEM's: wait a
  // little, so the tile is mostly served once, with them.
  if (withBuildings) {
    await buildingTilesReady(BUILDING_WAIT_MS);
    if (abort.signal.aborted) throw abortError();
  }
  // Recorded just before the footprints are read: a building tile landing
  // after this has a newer version, and gets the tile refreshed.
  // Re-set, so the map stays in serving order and the oldest is dropped.
  const servedKey = `${id}/${z}/${x}/${y}`;
  served.delete(servedKey);
  served.set(servedKey, version);
  if (served.size > MAX_SERVED) served.delete(served.keys().next().value);
  let buildings = null;
  if (withBuildings) {
    buildingList ??= queryBuildings();
    buildings = packBuildings(buildingList, { z, x0: x * T, y0: y * T, w: T, h: T }, T)?.buildings ?? null;
  }
  if (!buildings && !edited(z, x, y)) {
    const res = await fetch(url, { signal: abort.signal });
    if (!res.ok) throw httpError(res.status, `DEM tile ${res.status}: ${url}`);
    return { data: await res.arrayBuffer() };
  }
  const rid = nextId++;
  const data = await new Promise((resolve, reject) => {
    requests.set(rid, { resolve, reject });
    getWorker().postMessage(
      { type: "tile", id: rid, url, encoding: src.encoding, z, x, y, tileSize: T, buildings },
      buildingTransfers(buildings),
    );
  });
  return { data };
}

const protocolUrl = (id) => `${PROTOCOL}://${id}/{z}/{x}/{y}?g=${generation}`;

// Switch the sources to the protocol (the first edit, or buildings turned
// on). False if their TileJSON hasn't loaded yet; the edits still count
// for the field.
function install() {
  if (installed) return true;
  const found = {};
  for (const id of DEM_EDIT_SOURCES) {
    const src = map.getSource(id);
    if (!src?.tiles?.length) return false;
    found[id] = { url: src.tiles[0], encoding: src.encoding ?? "mapbox", tileSize: src.tileSize ?? 512 };
  }
  if (!originals) maplibregl.addProtocol(PROTOCOL, loadTile);
  originals = found;
  installed = true;
  sendDeltas([...tiles.values()]);
  reloadAll();
  return true;
}

// Every tile served again (setTiles reloads them all, cached ones too), so
// there's nothing left to refresh.
function reloadAll() {
  generation++;
  served.clear();
  dirtyBox = null;
  for (const id of DEM_EDIT_SOURCES) map.getSource(id)?.setTiles([protocolUrl(id)]);
}

// Back on the sources' own tiles (nothing edited, no buildings).
function uninstall() {
  installed = false;
  for (const id of DEM_EDIT_SOURCES) map.getSource(id)?.setTiles([originals[id].url]);
  served.clear();
  dirtyBox = null;
}

// Reload the served tiles over `box` that came before its latest change,
// per source (MapLibre only reloads the ones it has).
function refreshIn(box) {
  const edits = [...tiles.values()].filter((t) => boxesMeet(t.box, box));
  const marks = [...buildingMarks.values()].filter((m) => boxesMeet(m.box, box));
  if (!edits.length && !marks.length) return;
  const bySource = new Map();
  for (const [key, v] of served) {
    const [id, zs, xs, ys] = key.split("/");
    const z = +zs, x = +xs, y = +ys;
    if (!boxesMeet(tileBox(z, x, y), box) || v >= tileVersion(id, z, x, y, edits, marks)) continue;
    if (!bySource.has(id)) bySource.set(id, []);
    bySource.get(id).push({ z, x, y });
  }
  for (const [id, list] of bySource) {
    try {
      map.refreshTiles(id, list);
    } catch {
      // The style was swapped out from under us.
    }
  }
}

// Tiles in the dirty box served before its latest change.
function refreshDirty() {
  refreshTimer = null;
  if (!installed || !dirtyBox) return;
  const box = dirtyBox;
  dirtyBox = null;
  refreshIn(box);
}

function scheduleRefresh() {
  if (!refreshTimer) refreshTimer = setTimeout(refreshDirty, REFRESH_MS);
}

// The basemap's buildings went into the terrain or came out of it.
function onBuildingsSwitch(on) {
  buildingList = null;
  buildingMarks.clear();
  if (on) {
    if (installed) reloadAll();
    // The DEM's TileJSON hasn't loaded yet: once the map has settled.
    else if (!install()) map.once("idle", () => buildingsInTerrain() && install());
  } else if (installed) {
    if (tiles.size) reloadAll();
    else uninstall();
  }
}

// A building tile landed: its footprints are read afresh, and the served
// DEM tiles under it that came before it are refreshed.
function onBuildingTile(tileID) {
  const { z, x, y } = tileID.canonical;
  const key = `${z}/${x}/${y}`;
  buildingList = null;
  const box = tileBox(z, x, y);
  buildingMarks.delete(key);
  buildingMarks.set(key, { box, version: ++version });
  if (buildingMarks.size > MAX_BUILDING_MARKS) buildingMarks.delete(buildingMarks.keys().next().value);
  dirtyBox = union(dirtyBox, box);
  if (installed) scheduleRefresh();
}

// Tiles served before their latest change (cached out of view while it
// happened) are refreshed once the map settles over them.
export function setupTerrainEdits() {
  setupBasemapBuildings();
  onBuildingsInTerrain(onBuildingsSwitch);
  if (buildingsInTerrain()) onBuildingsSwitch(true);
  // The building source, found again after a style load.
  let bsrc = null;
  map.on("style.load", () => (bsrc = null));
  map.on("sourcedata", (e) => {
    if (!e.tile || !buildingsInTerrain()) return;
    bsrc ||= buildingSource();
    // The source is usually the basemap's whole vector source: its tiles
    // below the buildings' minzoom (roads, water, …) carry none.
    if (bsrc && e.sourceId === bsrc.source && e.tile.tileID.canonical.z >= bsrc.minzoom) {
      onBuildingTile(e.tile.tileID);
    }
  });
  map.on("moveend", () => {
    if (!installed) return;
    const view = viewBox();
    if (view) refreshIn(view);
  });
}

// The view's Mercator box, grown by half its size each way (null if the
// map can't say).
function viewBox() {
  let b;
  try {
    b = map.getBounds();
  } catch {
    return null;
  }
  const sw = maplibregl.MercatorCoordinate.fromLngLat(b.getSouthWest());
  const ne = maplibregl.MercatorCoordinate.fromLngLat(b.getNorthEast());
  const x0 = Math.min(sw.x, ne.x), x1 = Math.max(sw.x, ne.x);
  const y0 = Math.min(sw.y, ne.y), y1 = Math.max(sw.y, ne.y);
  const mx = (x1 - x0) / 2, my = (y1 - y0) / 2;
  return { x0: x0 - mx, y0: y0 - my, x1: x1 + mx, y1: y1 + my };
}
