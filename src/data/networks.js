// ====================================================================
// Facts about the two core reach networks that more than one mode needs
// (DOM-free):
//
//   - where NWM channel_rt files are (nwmFileUrl), and the sorted COMID list
//     every CONUS file shares (nwmFeatureIds / nwmFeatureTable, ~0.7 MB read
//     once, then IndexedDB, keyed by its compressed size as a fingerprint
//     that each hour's read re-checks). NWM forecasts read rows by it; the
//     retrospective zarr has the same order.
//   - the NextGen ↔ NWM crosswalk: each COMID's outlet wb-N (ngenCrosswalk),
//     which the flood map uses for ngen runs.
// ====================================================================
import { NWM_BASE, NWM_CONFIGS } from "../config.js";
import { runTask } from "./loader.js";

const HOUR_MS = 3600 * 1000;

// ---- File names ---------------------------------------------------------

const pad = (n, w) => String(n).padStart(w, "0");
const ymd = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1, 2)}${pad(d.getUTCDate(), 2)}`;

// URL of one file. `cycle` is a Date at the cycle hour (UTC); `step` is the
// forecast hour, or null for an analysis tm00.
export function nwmFileUrl(configKey, cycle, member, step) {
  const cfg = NWM_CONFIGS[configKey];
  const m = String(member ?? 1);
  const folder = cfg.folder.replace("{m}", m);
  const file = cfg.file.replace("{m}", m);
  const suffix = step == null ? "tm00" : `f${pad(step, 3)}`;
  return (
    `${NWM_BASE}/nwm.${ymd(cycle)}/${folder}/` +
    `nwm.t${pad(cycle.getUTCHours(), 2)}z.${cfg.product}.${file}.${suffix}.conus.nc`
  );
}

const DB_NAME = "datastream-viewer-nwm";
const STORE = "tables";
const IDS_KEY = "conus-feature-id";

function openDb() {
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function dbGet(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => resolve(null);
  });
}

async function dbPut(key, value) {
  const db = await openDb();
  if (!db) return;
  db.transaction(STORE, "readwrite").objectStore(STORE).put(value, key);
}

let idTable = null; // Promise<{ ids: Float64Array, fingerprint }>

// The sorted COMIDs of every CONUS channel_rt file, read from `url` the
// first time (then IndexedDB).
export function nwmFeatureIds(url) {
  if (!idTable) {
    idTable = (async () => {
      const cached = await dbGet(IDS_KEY);
      if (cached?.ids?.length) return cached;
      const { ids, fingerprint } = await runTask({ type: "nwmIds", url });
      dbPut(IDS_KEY, { ids, fingerprint, savedAt: Date.now() });
      return { ids, fingerprint };
    })();
    idTable.catch(() => {
      idTable = null;
    });
  }
  return idTable;
}

// Forget the cached table (an hour's read found a different reach list).
export async function dropFeatureIds() {
  idTable = null;
  await dbPut(IDS_KEY, null);
}

// The table without a file in hand (the retrospective uses the same
// order): read it, if it isn't cached, from a short-range file six hours
// back, which is always published by then.
export function nwmFeatureTable() {
  const cycle = new Date(Math.floor(Date.now() / HOUR_MS) * HOUR_MS - 6 * HOUR_MS);
  return nwmFeatureIds(nwmFileUrl("short_range", cycle, 1, 1));
}

// A COMID's row in the table, or -1.
export function nwmRowOf(ids, comid) {
  let lo = 0;
  let hi = ids.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ids[mid] < comid) lo = mid + 1;
    else hi = mid;
  }
  return ids[lo] === comid ? lo : -1;
}

// ---- NextGen crosswalk ----------------------------------------------------

const CROSSWALK_KEY = "ngen-nwm-crosswalk";
let crosswalk = null; // Promise<{ comids, wbs }>

// Each COMID's outlet hydrofabric flowpath (data/workers/crosswalk.js):
// { comids: Float64Array (ascending), wbs: Float64Array }. 2.4 MB the first
// time, then IndexedDB.
export function ngenCrosswalk() {
  if (!crosswalk) {
    crosswalk = (async () => {
      const cached = await dbGet(CROSSWALK_KEY);
      if (cached?.comids?.length) return cached;
      const table = await runTask({ type: "crosswalk" });
      dbPut(CROSSWALK_KEY, { ...table, savedAt: Date.now() });
      return table;
    })();
    crosswalk.catch(() => {
      crosswalk = null;
    });
  }
  return crosswalk;
}

// The N of the wb-N at a COMID's outlet, or undefined.
export function outletWbOf(table, comid) {
  const i = nwmRowOf(table.comids, comid);
  return i < 0 ? undefined : table.wbs[i];
}
