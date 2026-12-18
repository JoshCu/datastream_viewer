// ====================================================================
// Computed catchment TWI kept in IndexedDB, so a place visited before shows
// at once. One record per (algorithm version, resolution, catchment):
// key `${version}/${res}/${id}`. Values computed over edited terrain are
// never saved. Its own database, as the USGS catalog has.
// ====================================================================
import { TWI_ALGORITHM_VERSION } from "./constants.js";

const DB_NAME = "datastream-viewer-twi";
const STORE = "catchments";

let dbPromise = null;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      let req;
      try {
        req = indexedDB.open(DB_NAME, 1);
      } catch {
        resolve(null);
        return;
      }
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => {
        const db = req.result;
        // Closed under us (site data cleared, a newer version opened):
        // open again next time.
        db.onclose = () => (dbPromise = null);
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        dropOldVersions(db);
        resolve(db);
      };
      // No IndexedDB (private mode, blocked): just don't persist.
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    });
  }
  return dbPromise;
}

const prefix = (res) => `${TWI_ALGORITHM_VERSION}/${res}/`;

// Values from another algorithm version are never read again.
function dropOldVersions(db) {
  try {
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    const keep = `${TWI_ALGORITHM_VERSION}/`;
    store.openKeyCursor().onsuccess = (e) => {
      const cursor = e.target.result;
      if (!cursor) return;
      if (!String(cursor.key).startsWith(keep)) store.delete(cursor.primaryKey);
      cursor.continue();
    };
  } catch (err) {
    console.warn("TWI cache: couldn't tidy", err);
  }
}

// Every saved catchment at `res`: Map<id, record>.
export async function loadCached(res) {
  const db = await openDb();
  const out = new Map();
  if (!db) return out;
  const p = prefix(res);
  return new Promise((resolve) => {
    let req;
    try {
      req = db.transaction(STORE).objectStore(STORE).openCursor(IDBKeyRange.bound(p, p + "\uffff"));
    } catch (err) {
      console.warn("TWI cache: couldn't read", err);
      resolve(out);
      return;
    }
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return resolve(out);
      out.set(Number(cursor.key.slice(p.length)), cursor.value);
      cursor.continue();
    };
    req.onerror = () => resolve(out);
  });
}

// Save `records` ([id, record] pairs) at `res`.
export async function saveCached(res, records) {
  if (!records.length) return;
  const db = await openDb();
  if (!db) return;
  const p = prefix(res);
  try {
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    for (const [id, rec] of records) store.put(rec, p + id);
  } catch (err) {
    console.warn("TWI cache: couldn't save", err);
  }
}

// Forget every saved catchment.
export async function clearCached() {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(STORE, "readwrite").objectStore(STORE).clear();
  } catch (err) {
    console.warn("TWI cache: couldn't clear", err);
  }
}
