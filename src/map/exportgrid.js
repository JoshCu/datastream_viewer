// ====================================================================
// Coordinate frames for the export's grid and frame labels (map/export.js).
//
// A frame maps lon/lat to its own (x, y) and back. Grid lines are lines of
// constant x or y in the frame, so in a north-up Mercator image they're
// straight for the geographic and Web Mercator frames and slightly curved for
// UTM; they're drawn as sampled polylines either way. Pure: no map, no DOM.
// ====================================================================

const R = 6378137; // WGS84 semi-major axis (and the Web Mercator sphere)
const DEG = Math.PI / 180;

// ---- Steps -------------------------------------------------------------

const niceSteps = (min, max) => {
  const out = [];
  for (let p = min; p <= max; p++) for (const k of [1, 2, 5]) out.push(k * 10 ** p);
  return out;
};

const DEG_STEPS = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 45];
const DMS_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 18000, 36000, 54000, 108000, 162000].map(
  (s) => s / 3600,
);
const METRE_STEPS = niceSteps(1, 6); // 10 m … 5,000 km

// ---- Labels ------------------------------------------------------------

function decimal(v, pos, neg, step) {
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return `${Math.abs(v).toFixed(digits)}°${v > 0 ? pos : v < 0 ? neg : ""}`;
}

function dms(v, pos, neg, step) {
  const hemi = v > 0 ? pos : v < 0 ? neg : "";
  let s = Math.round(Math.abs(v) * 3600);
  const d = Math.floor(s / 3600);
  s -= d * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const pad = (n) => String(n).padStart(2, "0");
  if (step >= 1) return `${d}°${hemi}`;
  if (step >= 1 / 60 && s === 0) return `${d}°${pad(m)}′${hemi}`;
  return `${d}°${pad(m)}′${pad(s)}″${hemi}`;
}

function metres(v, suffix, step) {
  if (step >= 1000) {
    const digits = Math.max(0, -Math.floor(Math.log10(step / 1000) + 1e-9));
    return `${(v / 1000).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })} km${suffix}`;
  }
  return `${Math.round(v).toLocaleString("en-US")} m${suffix}`;
}

export const stepLabel = (frame, step) => {
  if (frame.units === "m") return step >= 1000 ? `${step / 1000} km` : `${step} m`;
  if (frame.key === "dms") {
    const s = Math.round(step * 3600);
    return s >= 3600 ? `${s / 3600}°` : s >= 60 ? `${s / 60}′` : `${s}″`;
  }
  return `${step}°`;
};

// ---- UTM (Snyder, "Map Projections: A Working Manual", 1987) -----------

const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
const K0 = 0.9996;
const M1 = 1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256;
const M2 = (3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024;
const M3 = (15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024;
const M4 = (35 * E2 ** 3) / 3072;
const E1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));

export const utmZone = (lng) => Math.min(60, Math.max(1, Math.floor((lng + 180) / 6) + 1));

function utmForward(lng, lat, lon0, falseNorthing) {
  const phi = lat * DEG;
  const sin = Math.sin(phi);
  const cos = Math.cos(phi);
  const tan = Math.tan(phi);
  const N = R / Math.sqrt(1 - E2 * sin * sin);
  const T = tan * tan;
  const C = EP2 * cos * cos;
  const A = cos * (lng - lon0) * DEG;
  const M = R * (M1 * phi - M2 * Math.sin(2 * phi) + M3 * Math.sin(4 * phi) - M4 * Math.sin(6 * phi));
  const x =
    K0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * EP2) * A ** 5) / 120) + 500000;
  const y =
    K0 *
      (M +
        N *
          tan *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * EP2) * A ** 6) / 720)) +
    falseNorthing;
  return [x, y];
}

function utmInverse(x, y, lon0, falseNorthing) {
  const mu = (y - falseNorthing) / K0 / (R * M1);
  const phi1 =
    mu +
    ((3 * E1) / 2 - (27 * E1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * E1 ** 2) / 16 - (55 * E1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * E1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * E1 ** 4) / 512) * Math.sin(8 * mu);
  const sin = Math.sin(phi1);
  const cos = Math.cos(phi1);
  const tan = Math.tan(phi1);
  const C1 = EP2 * cos * cos;
  const T1 = tan * tan;
  const N1 = R / Math.sqrt(1 - E2 * sin * sin);
  const R1 = (R * (1 - E2)) / (1 - E2 * sin * sin) ** 1.5;
  const D = (x - 500000) / (N1 * K0);
  const phi =
    phi1 -
    ((N1 * tan) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * D ** 4) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * D ** 6) / 720);
  const lam =
    (D - ((1 + 2 * T1 + C1) * D ** 3) / 6 + ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * D ** 5) / 120) /
    cos;
  return [lon0 + lam / DEG, phi / DEG];
}

// ---- Frames ------------------------------------------------------------

const identity = (lng, lat) => [lng, lat];

export const FRAMES = [
  {
    key: "deg",
    label: "Lon/lat, decimal degrees",
    units: "deg",
    steps: DEG_STEPS,
    make: () => ({ forward: identity, inverse: identity }),
    labelX: (v, step) => decimal(v, "E", "W", step),
    labelY: (v, step) => decimal(v, "N", "S", step),
  },
  {
    key: "dms",
    label: "Lon/lat, degrees-minutes-seconds",
    units: "deg",
    steps: DMS_STEPS,
    make: () => ({ forward: identity, inverse: identity }),
    labelX: (v, step) => dms(v, "E", "W", step),
    labelY: (v, step) => dms(v, "N", "S", step),
  },
  {
    key: "3857",
    label: "Web Mercator (EPSG:3857), metres",
    units: "m",
    steps: METRE_STEPS,
    make: () => ({
      forward: (lng, lat) => [R * lng * DEG, R * Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2))],
      inverse: (x, y) => [x / R / DEG, (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) / DEG],
    }),
    labelX: (v, step) => metres(v, "E", step),
    labelY: (v, step) => metres(v, "N", step),
  },
  {
    key: "utm",
    label: "UTM (zone of the area's centre), metres",
    units: "m",
    steps: METRE_STEPS,
    // UTM's zone and hemisphere come from the area's centre; the grid is that
    // zone's, extended past the zone's edges if the area crosses them.
    make: ([w, s, e, n]) => {
      const zone = utmZone((w + e) / 2);
      const south = (s + n) / 2 < 0;
      const lon0 = (zone - 1) * 6 - 180 + 3;
      const fn = south ? 10_000_000 : 0;
      return {
        name: `UTM ${zone}${south ? "S" : "N"}`,
        forward: (lng, lat) => utmForward(lng, lat, lon0, fn),
        inverse: (x, y) => utmInverse(x, y, lon0, fn),
      };
    },
    labelX: (v, step) => metres(v, "E", step),
    labelY: (v, step) => metres(v, "N", step),
  },
];

export const frameByKey = (key) => FRAMES.find((f) => f.key === key) ?? FRAMES[0];

// The frame's name for a given area (UTM's names its zone).
export const frameName = (key, bounds) => {
  const f = frameByKey(key);
  return (bounds && f.make(bounds).name) || f.label;
};

const MAX_LINES = 200; // per direction; a finer step than this falls back to auto
const SAMPLES = 48; // points per grid line

// The frame's (x, y) range over `bounds`, from points along its edges.
function frameRange(proj, [w, s, e, n]) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    for (const [lng, lat] of [
      [w + t * (e - w), s],
      [w + t * (e - w), n],
      [w, s + t * (n - s)],
      [e, s + t * (n - s)],
    ]) {
      const [x, y] = proj.forward(lng, lat);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  return { x0, x1, y0, y1 };
}

const autoStep = (steps, span) => steps.find((s) => span / s <= 6) ?? steps[steps.length - 1];

/**
 * Grid lines for an image of `bounds` ([w, s, e, n]), `width` × `height` px.
 * `toPx(lng, lat)` gives a point's image pixel. `step` is in the frame's
 * units (degrees or metres), or null for automatic.
 *
 * Returns { xs, ys, step, auto, name }: `xs` are lines of constant x
 * (meridians, eastings), `ys` of constant y. Each line is
 * { value, label, points: [[px, py], …], top, bottom, left, right } where
 * the last four are the pixel positions at which it crosses that image edge
 * (null if it doesn't).
 */
export function frameGrid(frameKey, step, bounds, width, height, toPx) {
  const frame = frameByKey(frameKey);
  const proj = frame.make(bounds);
  const { x0, x1, y0, y1 } = frameRange(proj, bounds);
  let auto = !step;
  if (!auto && Math.max((x1 - x0) / step, (y1 - y0) / step) > MAX_LINES) auto = true;
  if (auto) step = autoStep(frame.steps, Math.max(x1 - x0, y1 - y0));

  // Integer multiples, so 0.1 steps don't drift into 0.30000000000000004.
  const values = (a, b) => {
    const out = [];
    for (let k = Math.ceil(a / step - 1e-9); k * step <= b + 1e-9 * step; k++) out.push(k * step);
    return out;
  };

  const line = (pts) => {
    const cross = (axis, edge) => {
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1][axis] - edge;
        const b = pts[i][axis] - edge;
        if (a === 0) return pts[i - 1][1 - axis];
        if (b === 0) return pts[i][1 - axis];
        if ((a < 0) !== (b < 0)) {
          const t = a / (a - b);
          return pts[i - 1][1 - axis] + t * (pts[i][1 - axis] - pts[i - 1][1 - axis]);
        }
      }
      return null;
    };
    return { points: pts, top: cross(1, 0), bottom: cross(1, height), left: cross(0, 0), right: cross(0, width) };
  };

  const sample = (fn) => Array.from({ length: SAMPLES + 1 }, (_, i) => fn(i / SAMPLES));

  const xs = values(x0, x1).map((v) => ({
    value: v,
    label: frame.labelX(v, step),
    ...line(sample((t) => toPx(...proj.inverse(v, y0 + t * (y1 - y0))))),
  }));
  const ys = values(y0, y1).map((v) => ({
    value: v,
    label: frame.labelY(v, step),
    ...line(sample((t) => toPx(...proj.inverse(x0 + t * (x1 - x0), v)))),
  }));
  return { xs, ys, step, auto, name: proj.name ?? frame.label };
}
