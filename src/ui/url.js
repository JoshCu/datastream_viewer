// ====================================================================
// The core link components (ui/settings.js) for panels, S3 and camera:
//   open=<panel keys>                         the expanded panels
//   bucket=<name>&path=<prefix>               the S3 browser's folder
//   map=<zoom>/<lat>/<lng>[/<bearing>[/<pitch>]]  the camera
// (`layers` is map/layers.js's.)
//
// `open` lists the collapsible panels (by their `data-url-key`) that are
// expanded, so a link reopens the same panels, and a title click remembers
// that one panel. Opening a panel only shows its settings: what's drawn is
// the layers menu's and the timeline's.
// `bucket`/`path` are only written while the S3 panel is open and the user
// has actually navigated it, so a plain visit doesn't pick up the default
// bucket. `map` is the camera, written after each move (MapLibre's own hash
// format), and not remembered: a visit without a link starts at the default
// view.
// ====================================================================
import { map, s3State } from "../state.js";
import { setting } from "./settings.js";

// Panel keys from before their panel became a plugin (keyed by its id).
const OLD_OPEN_KEYS = { gages: "usgs" };

const open = setting({
  key: "open",
  label: "Open panels",
  merge: "keys",
  default: [],
  encode: (keys) => (keys.length ? keys.join(",") : null),
  decode: (s) => s.split(",").filter(Boolean).map((k) => OLD_OPEN_KEYS[k] ?? k),
});
for (const [from, to] of Object.entries(OLD_OPEN_KEYS)) open.renameKey(from, to);

const s3 = setting({
  key: "s3",
  label: "S3 location",
  params: ["bucket", "path"],
  default: null,
  remember: false,
  encode: (v) => (v ? [v.bucket, v.path] : [null, null]),
  decode: ([bucket, path]) => (bucket && path ? { bucket, path } : undefined),
  summary: (v) => (v ? `${v.bucket}/${v.path}` : "—"),
});

const camera = setting({
  key: "map",
  label: "Map view",
  default: null,
  remember: false,
  decode: (s) => (parseView(s) ? s : undefined),
  live: () => (map ? viewString(map) : null),
  summary: (v) => (v ? v.split("/").slice(0, 3).join(" / ") : "default"),
});

// A click on a panel's title: remember that one panel open or closed.
export function savePanelOpen(key, on) {
  open.setKey(key, on);
}

// The open panels came from a link (they get a highlight).
export const openFromLink = () => open.fromUrl || s3.fromUrl;

// Panel keys to open on load. A legacy `?bucket=&path=` link implies the S3
// panel, since that's what it was pointing at.
export function initialOpenPanels() {
  const keys = new Set(open.value);
  if (s3.fromUrl) keys.add("s3");
  return keys;
}

// The S3 folder a link points at: { bucket, path }, or null.
export function initialS3Location() {
  return s3.fromUrl ? s3.value : null;
}

// Record the open panels and the S3 location from the current panel + S3
// state.
export function syncUrl() {
  const keys = [...document.querySelectorAll(".panel[data-url-key]:not(.collapsed)")].map(
    (el) => el.dataset.urlKey,
  );
  // Keys with no panel (yet): a plugin's, whose panel the host adds once
  // it's set up, or one that's turned off. Kept as they are.
  const present = new Set([...document.querySelectorAll(".panel[data-url-key]")].map((el) => el.dataset.urlKey));
  keys.push(...[...open.value].filter((k) => !present.has(k)));
  // Unchanged (the remembered set on a plain visit): keep the URL plain.
  const same = keys.length === open.value.size && keys.every((k) => open.value.has(k));
  if (!same || open.fromUrl) open.note(keys);
  s3.note(
    keys.includes("s3") && s3State.used && s3State.currentBucket
      ? { bucket: s3State.currentBucket, path: s3State.currentPath }
      : null,
  );
}

// ---- Camera ----------------------------------------------------------

// { zoom, center, bearing, pitch } from a `map=` value, or null if malformed.
function parseView(raw) {
  const [zoom, lat, lng, bearing = 0, pitch = 0] = raw.split("/").map(Number);
  const ok = [zoom, lat, lng, bearing, pitch].every(Number.isFinite);
  if (!ok || Math.abs(lat) > 90) return null;
  return { zoom, center: [lng, lat], bearing, pitch };
}

// Map options for the camera in `map=`, or {} when it's absent or malformed.
export function initialMapView() {
  return (camera.value && parseView(camera.value)) || {};
}

// The camera as a `map=` value.
function viewString(map) {
  const zoom = map.getZoom();
  const { lng, lat } = map.getCenter().wrap();
  const bearing = map.getBearing();
  const pitch = map.getPitch();
  // Enough decimals for about a pixel at this zoom (as MapLibre's hash does).
  const digits = Math.max(0, Math.ceil((zoom * Math.LN2 + Math.log(512 / 360 / 0.5)) / Math.LN10));
  const parts = [zoom.toFixed(2), lat.toFixed(digits), lng.toFixed(digits)];
  const round = (v) => String(Math.round(v * 10) / 10);
  if (bearing || pitch) parts.push(round(bearing));
  if (pitch) parts.push(round(pitch));
  return parts.join("/");
}

export function syncMapView(map) {
  camera.note(viewString(map));
}
