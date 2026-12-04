// ====================================================================
// Map annotations: the features, the selection, undo/redo and saving.
//
// Each annotation is a GeoJSON Feature in lon/lat whose properties say how
// it's drawn (see ANNOT_DEFAULTS); `aid` is its id. The list is saved to
// localStorage on every change, and every change that should be undoable
// goes through commit(), which snapshots the list first. A shape being drawn
// is the `draft`, shown like the rest but not yet in the list.
//
// No map here: annotate/layers.js draws what this holds, annotate/tools.js
// turns pointer input into changes, ui/annotatepanel.js owns the DOM.
// ====================================================================

const STORAGE_KEY = "annotations";
const MAX_UNDO = 100;

// Kinds, what geometry each makes, and how it's drawn.
export const KINDS = {
  marker: { label: "Marker", geometry: "Point" },
  text: { label: "Text", geometry: "Point" },
  freehand: { label: "Freehand", geometry: "LineString" },
  line: { label: "Line", geometry: "LineString" },
  arrow: { label: "Arrow", geometry: "LineString" },
  rect: { label: "Rectangle", geometry: "Polygon" },
  circle: { label: "Circle", geometry: "Polygon" },
  polygon: { label: "Polygon", geometry: "Polygon" },
};

// Style properties every annotation carries (not all apply to every kind).
export const ANNOT_DEFAULTS = {
  color: "#e11d48",
  width: 3, // line width, px
  dashed: false,
  fillOpacity: 0.15, // shapes
  icon: "pin", // markers
  iconSize: 30, // marker badge size (a pin is a little taller)
  label: "", // markers (under the icon) and text
  textSize: 14, // text and marker labels
  box: "light", // text background: none | light | dark
  unit: "px", // what width / iconSize / textSize are in: px, or a SIZE_UNITS ground unit
};

// A marker's iconSize at 1× of its image (the badge icons are 30 px).
export const ICON_BASE_PX = 30;

// ---- Units ---------------------------------------------------------------
//
// A mark's sizes are screen pixels, or a distance on the ground (so it
// grows and shrinks with the map). Ground sizes become pixels per zoom
// level in annotate/layers.js.

export const SIZE_UNITS = { px: "px", m: "m", km: "km", ft: "ft", mi: "mi" };
export const UNIT_METRES = { m: 1, km: 1000, ft: 0.3048, mi: 1609.344 };
const MERC_R = 6378137;

// Ground metres per css pixel at zoom 0 (512 px tiles) at a latitude.
export const metresPerPx0 = (lat) => (2 * Math.PI * MERC_R * Math.cos((lat * Math.PI) / 180)) / 512;

// A size in `unit` as css px at `zoom`, at latitude `lat`.
export function sizeToPx(v, unit, lat, zoom) {
  if (!UNIT_METRES[unit]) return v;
  return (v * UNIT_METRES[unit] * 2 ** zoom) / metresPerPx0(lat);
}

export function pxToSize(px, unit, lat, zoom) {
  if (!UNIT_METRES[unit]) return px;
  return (px * metresPerPx0(lat)) / 2 ** zoom / UNIT_METRES[unit];
}

// Round a size to something typeable (3 significant figures).
export const roundSize = (v) => (v ? Number(v.toPrecision(3)) : 0);

// The latitude a mark's ground sizes are measured at (its middle).
export function annotLat(f) {
  const g = f?.geometry;
  if (!g) return 0;
  if (g.type === "Point") return g.coordinates[1];
  const pts = g.type === "LineString" ? g.coordinates : g.coordinates[0];
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    if (p[1] < lo) lo = p[1];
    if (p[1] > hi) hi = p[1];
  }
  return Number.isFinite(lo) ? (lo + hi) / 2 : 0;
}

let features = [];
let draft = null;
let selected = null; // aid
let nextId = 1;
const undoStack = [];
const redoStack = [];
const listeners = new Set();

export const onAnnotChange = (fn) => listeners.add(fn);
// `what`: "data" (features changed), "selection", "draft".
function emit(what) {
  for (const fn of listeners) fn(what);
}

// ---- Reading -----------------------------------------------------------

export const annotations = () => features;
export const annotDraft = () => draft;
export const selectedId = () => selected;
export const selectedAnnot = () => features.find((f) => f.properties.aid === selected) ?? null;
export const annotById = (aid) => features.find((f) => f.properties.aid === aid) ?? null;
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;

// ---- Saving ------------------------------------------------------------

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ type: "FeatureCollection", features }));
  } catch {
    // Full or blocked storage: the annotations still last this visit.
  }
}

export function loadSavedAnnotations() {
  try {
    const fc = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (fc?.features) features = fc.features.map(normalize).filter(Boolean);
  } catch {
    features = [];
  }
  nextId = Math.max(0, ...features.map((f) => f.properties.aid)) + 1;
  emit("data");
}

// ---- Changing ----------------------------------------------------------

const snapshot = () => JSON.stringify(features);

// Record the current list for undo, before a change.
export function checkpoint() {
  undoStack.push(snapshot());
  if (undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack.length = 0;
}

// Apply `fn(features)` as one undoable change (it may mutate or return a new list).
export function commit(fn, { undoable = true } = {}) {
  if (undoable) checkpoint();
  features = fn(features) ?? features;
  if (selected !== null && !annotById(selected)) selected = null;
  save();
  emit("data");
}

// A change that's already been checkpointed (a drag in progress): no new undo step.
export const touch = () => {
  save();
  emit("data");
};

export function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  features = JSON.parse(undoStack.pop());
  if (selected !== null && !annotById(selected)) selected = null;
  save();
  emit("data");
}

export function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  features = JSON.parse(redoStack.pop());
  if (selected !== null && !annotById(selected)) selected = null;
  save();
  emit("data");
}

export function makeAnnot(kind, geometry, style) {
  return { type: "Feature", geometry, properties: { ...ANNOT_DEFAULTS, ...style, kind, aid: nextId++ } };
}

export function addAnnot(feature) {
  commit((list) => [...list, feature]);
  select(feature.properties.aid);
}

export function removeAnnot(aid) {
  commit((list) => list.filter((f) => f.properties.aid !== aid));
}

export function clearAnnots() {
  if (!features.length) return;
  commit(() => []);
}

// Style or label changes to one annotation. Typing in the label box makes
// many small changes; `coalesce` folds a run of them into one undo step.
let lastEdit = null;
export function updateAnnot(aid, props, { coalesce = null, geometry = null } = {}) {
  const f = annotById(aid);
  if (!f) return;
  const key = coalesce && `${aid}:${coalesce}`;
  if (!key || key !== lastEdit) checkpoint();
  lastEdit = key;
  Object.assign(f.properties, props);
  if (geometry) f.geometry = geometry;
  save();
  emit("data");
}
export const endEdit = () => {
  lastEdit = null;
};

export function select(aid) {
  if (aid === selected) return;
  selected = aid;
  lastEdit = null;
  emit("selection");
}

export function setDraft(f) {
  draft = f;
  emit("draft");
}

// Imported GeoJSON (ours or anyone's): split multi-geometries, fill in style
// properties, and give each a fresh id. Returns how many were added.
export function importAnnots(fc) {
  const added = [];
  for (const f of fc.features ?? (fc.type === "Feature" ? [fc] : [])) {
    for (const single of explode(f)) {
      const n = normalize(single);
      if (!n) continue;
      n.properties.aid = nextId++;
      added.push(n);
    }
  }
  if (added.length) commit((list) => [...list, ...added]);
  return added.length;
}

function explode(f) {
  const g = f?.geometry;
  if (!g) return [];
  const multi = { MultiPoint: "Point", MultiLineString: "LineString", MultiPolygon: "Polygon" }[g.type];
  if (multi) return g.coordinates.map((c) => ({ ...f, geometry: { type: multi, coordinates: c } }));
  if (g.type === "GeometryCollection") return g.geometries.flatMap((geometry) => explode({ ...f, geometry }));
  return [f];
}

const KIND_FOR_GEOMETRY = { Point: "marker", LineString: "line", Polygon: "polygon" };

function normalize(f) {
  const type = f?.geometry?.type;
  if (!KIND_FOR_GEOMETRY[type]) return null;
  const p = f.properties ?? {};
  const kind = KINDS[p.kind]?.geometry === type ? p.kind : KIND_FOR_GEOMETRY[type];
  const props = { ...ANNOT_DEFAULTS, kind, aid: Number(p.aid) || nextId++ };
  for (const k of Object.keys(ANNOT_DEFAULTS)) {
    if (p[k] !== undefined && typeof p[k] === typeof ANNOT_DEFAULTS[k]) props[k] = p[k];
  }
  migrateStyle(p, props);
  if (!props.label && typeof (p.name ?? p.title) === "string") props.label = p.name ?? p.title;
  return { type: "Feature", geometry: { type, coordinates: f.geometry.coordinates }, properties: props };
}

// Older saves had `size`, a multiplier of the icon, and no unit.
export function migrateStyle(saved, out) {
  if (typeof saved.iconSize !== "number" && typeof saved.size === "number") out.iconSize = saved.size * ICON_BASE_PX;
  if (!SIZE_UNITS[out.unit]) out.unit = "px";
  return out;
}

export const annotsGeoJSON = () => ({ type: "FeatureCollection", features });

// ---- Geometry ----------------------------------------------------------

const DEG = Math.PI / 180;
const EARTH_R = 6371008.8;

export const mercX = (lng) => (lng + 180) / 360;
export const mercY = (lat) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2)) / Math.PI) / 2;
export const lngOf = (x) => x * 360 - 180;
export const latOf = (y) => (2 * Math.atan(Math.exp((1 - 2 * y) * Math.PI)) - Math.PI / 2) / DEG;

const mapCoords = (g, fn) => {
  if (g.type === "Point") return { ...g, coordinates: fn(g.coordinates) };
  if (g.type === "LineString") return { ...g, coordinates: g.coordinates.map(fn) };
  return { ...g, coordinates: g.coordinates.map((ring) => ring.map(fn)) };
};

// Move a geometry by (dx, dy) in Mercator units, so a shape keeps its form.
export const translate = (g, dx, dy) =>
  mapCoords(g, ([lng, lat]) => [lngOf(mercX(lng) + dx), latOf(mercY(lat) + dy)]);

export function haversine([lng1, lat1], [lng2, lat2]) {
  const a =
    Math.sin(((lat2 - lat1) * DEG) / 2) ** 2 +
    Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(((lng2 - lng1) * DEG) / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}

const pathLength = (pts) => pts.slice(1).reduce((sum, p, i) => sum + haversine(pts[i], p), 0);

// Spherical polygon area (m²), from the ring's lon/lat.
function ringArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [l1, p1] = ring[i];
    const [l2, p2] = ring[i + 1];
    sum += (l2 - l1) * DEG * (2 + Math.sin(p1 * DEG) + Math.sin(p2 * DEG));
  }
  return Math.abs((sum * EARTH_R * EARTH_R) / 2);
}

// A circle of `radius` metres around `center`, as a closed ring.
export function circleRing([lng, lat], radius, steps = 72) {
  const d = radius / EARTH_R;
  const la = lat * DEG;
  const lo = lng * DEG;
  const ring = [];
  for (let i = 0; i <= steps; i++) {
    const b = (i / steps) * 2 * Math.PI;
    const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
    const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
    ring.push([lo2 / DEG, la2 / DEG]);
  }
  return ring;
}

// A circle mark's centre and radius (m), from its ring: the ring starts due
// north of the centre and is halfway round due south.
export function circleOf(f) {
  const ring = f.geometry.coordinates[0];
  const n = ring.length - 1;
  let center;
  if (n >= 4 && n % 2 === 0) {
    const [N, S] = [ring[0], ring[n / 2]];
    center = [(N[0] + S[0]) / 2, (N[1] + S[1]) / 2];
  } else {
    const pts = ring.slice(0, n);
    center = [0, 1].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
  }
  return { center, radius: haversine(center, ring[0]) };
}

// A rectangle mark's corners in Mercator [x, y] (4, not closed).
export const rectCorners = (f) => f.geometry.coordinates[0].slice(0, 4).map(([lng, lat]) => [mercX(lng), mercY(lat)]);

// A closed lon/lat polygon from Mercator corners.
export const rectFromCorners = (cs) => ({
  type: "Polygon",
  coordinates: [[...cs, cs[0]].map(([x, y]) => [lngOf(x), latOf(y)])],
});

// { width, height } (m) of a rectangle mark: its first and second sides.
export function rectSize(f) {
  const r = f.geometry.coordinates[0];
  return { width: haversine(r[0], r[1]), height: haversine(r[1], r[2]) };
}

// The same rectangle with sides `width` × `height` m about its centre.
export function resizeRect(f, width, height) {
  const cs = rectCorners(f);
  const cur = rectSize(f);
  const m = [0, 1].map((k) => cs.reduce((s, c) => s + c[k], 0) / 4);
  const a = [cs[1][0] - cs[0][0], cs[1][1] - cs[0][1]];
  const b = [cs[3][0] - cs[0][0], cs[3][1] - cs[0][1]];
  const sa = cur.width ? width / cur.width : 1;
  const sb = cur.height ? height / cur.height : 1;
  const corner = (i, j) => [m[0] + (i * a[0] * sa + j * b[0] * sb) / 2, m[1] + (i * a[1] * sa + j * b[1] * sb) / 2];
  return rectFromCorners([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]);
}

// { length } for lines, { area, perimeter } for shapes, in metres; null for points.
export function measure(f) {
  const g = f?.geometry;
  if (!g) return null;
  if (g.type === "LineString") return { length: pathLength(g.coordinates) };
  if (g.type === "Polygon") return { area: ringArea(g.coordinates[0]), perimeter: pathLength(g.coordinates[0]) };
  return null;
}

export function fmtLength(m) {
  if (m >= 1000) return `${(m / 1000).toFixed(m >= 100_000 ? 0 : m >= 10_000 ? 1 : 2)} km · ${(m / 1609.344).toFixed(2)} mi`;
  return `${m.toFixed(0)} m · ${(m * 3.28084).toFixed(0)} ft`;
}

export function fmtArea(m2) {
  if (m2 >= 1e6) return `${(m2 / 1e6).toFixed(m2 >= 1e8 ? 0 : 2)} km² · ${(m2 / 2589988.11).toFixed(2)} mi²`;
  return `${m2.toFixed(0)} m² · ${(m2 / 4046.856).toFixed(2)} acres`;
}
