// ====================================================================
// The site layer: every USGS site with a continuous record (catalog.js),
// coloured and filtered by what it observes, with its labels: the entries
// "Sites" and "Site labels". Independent of the loaded run — the run's own
// gages (the core's map/gages.js) are drawn as larger dots over these,
// filtered and coloured the same way through the service's siteGroups().
//
// Which of a site's series count is decided here, per series: the period
// (reporting recently / any time / overlapping or spanning a date range) and
// a minimum record length; a drainage-area range, the dams setting (from
// the station descriptions, dams.js) and the routing network
// (networkgages.js) then apply per site.
// Each feature carries `f`, the observation-type bitmask of its series that
// pass, so toggling a type only rebuilds the filter and colour expressions,
// while a period/area change recomputes `f` and resets the source data.
// ====================================================================
import { HIDDEN_FILTER } from "../../config.js";
import {
  OBS_TYPES as USGS_OBS_TYPES,
  ACTIVE_WINDOW_MS as USGS_ACTIVE_WINDOW_MS,
  SITES_SOURCE,
  SITES_LAYER,
  SITES_LABEL_LAYER,
} from "./constants.js";
import { onCatalogChange, getCatalog } from "./catalog.js";
import { damBelowMi, hasNoDams, MAX_BELOW_MI } from "./dams.js";
import { isOnNetwork } from "./networkgages.js";
import { showSiteInfo } from "./info.js";
import { hoverGage, leaveGageHover, runGageAt } from "../../map/interactions.js";

const SETTINGS_KEY = "usgs-sites-settings";
const DAY_MS = 86400000;
const YEAR_MS = 365.25 * DAY_MS;
const listeners = new Set();

// Which types are shown and which series count. Persisted, so a hidden type
// stays hidden across visits.
//   period: "recent" (reporting within USGS_ACTIVE_WINDOW_MS) | "all" | "range"
//   from, to: "YYYY-MM-DD" or "" (open), used when period is "range"
//   cover: the series must span the whole range, not just touch it
//   minYears: minimum begin-to-end length of a series (0 = any)
//   minArea, maxArea: drainage area bounds in mi² (null = open); a site with
//     no drainage area fails once either is set
//   dams: "any" | "below" (just below a dam, within belowMi) | "notBelow" |
//     "noDams" (none anywhere upstream)
//   belowMi: how far below a dam still counts, in miles
//   network: "any" | "nextgen" | "nwm" (on a reach of that routing network)
const settings = loadSettings();

function loadSettings() {
  const defaults = { hidden: [], period: "recent", from: "", to: "", cover: false, minYears: 0, minArea: null, maxArea: null, dams: "any", belowMi: 1, network: "any" };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    // Before periods there was only the "active only" switch.
    if (saved.period === undefined && saved.activeOnly === false) saved.period = "all";
    delete saved.activeOnly;
    return { ...defaults, ...saved };
  } catch {
    return defaults;
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the toggles still work for this session.
  }
}

export function isTypeShown(i) {
  return !settings.hidden.includes(USGS_OBS_TYPES[i].key);
}

// { period, from, to, cover, minYears, minArea, maxArea, dams, belowMi,
// network }, for the panel.
export function periodSettings() {
  const { period, from, to, cover, minYears, minArea, maxArea, dams, belowMi, network } = settings;
  return { period, from, to, cover, minYears, minArea, maxArea, dams, belowMi, network };
}

// fn() whenever the type toggles or the period settings change.
export function onSiteFilterChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setTypeShown(i, shown) {
  const key = USGS_OBS_TYPES[i].key;
  settings.hidden = settings.hidden.filter((k) => k !== key);
  if (!shown) settings.hidden.push(key);
  changed();
}

export function setAllTypesShown(shown) {
  settings.hidden = shown ? [] : USGS_OBS_TYPES.map((t) => t.key);
  changed();
}

// Any subset of { period, from, to, cover, minYears, minArea, maxArea, dams,
// belowMi, network }.
export function setPeriod(patch) {
  Object.assign(settings, patch);
  settings.minYears = Math.max(0, Number(settings.minYears) || 0);
  settings.belowMi = Math.min(MAX_BELOW_MI, bound(settings.belowMi) ?? MAX_BELOW_MI);
  settings.minArea = bound(settings.minArea);
  settings.maxArea = bound(settings.maxArea);
  changed();
}

// A non-negative number, or null for blank/invalid.
function bound(value) {
  if (value === "" || value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function changed() {
  saveSettings();
  applyData();
  applyStyle();
  for (const fn of listeners) fn();
}

// ---- Which series count ---------------------------------------------------

function dayMs(text) {
  const ms = text ? Date.parse(text) : NaN;
  return Number.isNaN(ms) ? null : ms;
}

// Everything the period, area, dams and network settings change, as a cache key.
function periodKey() {
  const { period, from, to, cover, minYears, minArea, maxArea, dams, belowMi, network } = settings;
  const range = period === "range" ? `${from}|${to}|${cover}` : "";
  const below = dams === "below" || dams === "notBelow" ? belowMi : "";
  return `${period}|${range}|${minYears}|${minArea}|${maxArea}|${dams}|${below}|${network}`;
}

// Whether a site passes the dams setting.
function damsPass(site) {
  const { dams, belowMi } = settings;
  if (dams === "noDams") return hasNoDams(site.no);
  if (dams === "any") return true;
  const mi = damBelowMi(site.no);
  const below = mi != null && mi <= belowMi;
  return dams === "below" ? below : !below;
}

let maskCache = { catalog: null, key: "", masks: null };

// Per catalog site (same order as catalog.sites), the bitmask of observation
// types with at least one series passing the period settings (0 for a site
// outside the drainage-area range or failing the dams or network setting).
// Null before the catalog has loaded.
export function filteredMasks() {
  const catalog = getCatalog();
  if (!catalog) return null;
  const key = periodKey();
  if (maskCache.catalog === catalog && maskCache.key === key) return maskCache.masks;

  const { params, sites, fetchedAt } = catalog;
  const since = settings.period === "recent" ? fetchedAt - USGS_ACTIVE_WINDOW_MS : null;
  const range = settings.period === "range";
  const from = range ? dayMs(settings.from) : null;
  const cover = settings.cover;
  // `to` is inclusive. A series that's still reporting ends "a few hours
  // ago", so when spanning a range that reaches today, reporting counts.
  let to = range ? dayMs(settings.to) : null;
  if (to != null) to += DAY_MS - 1;
  if (to != null && cover) to = Math.min(to, fetchedAt - USGS_ACTIVE_WINDOW_MS);
  const minMs = settings.minYears * YEAR_MS;
  const ranged = from != null || to != null;
  const { minArea, maxArea, network } = settings;
  const areaBound = minArea != null || maxArea != null;

  const masks = new Uint16Array(sites.length);
  sites.forEach((site, i) => {
    if (areaBound) {
      const area = site.area;
      if (area == null || (minArea != null && area < minArea) || (maxArea != null && area > maxArea)) return;
    }
    if (!damsPass(site)) return;
    if (network !== "any" && !isOnNetwork(site.no, network)) return;
    let mask = 0;
    for (const [p, begin, end] of site.series) {
      if (since != null && !(end != null && end >= since)) continue;
      if ((minMs || ranged) && (begin == null || end == null)) continue;
      if (minMs && end - begin < minMs) continue;
      if (ranged) {
        const out = cover
          ? (from != null && begin > from) || (to != null && end < to)
          : (to != null && begin > to) || (from != null && end < from);
        if (out) continue;
      }
      mask |= 1 << params[p].type;
    }
    masks[i] = mask;
  });
  maskCache = { catalog, key, masks };
  return masks;
}

// The sites on the map: those with a shown type among their filtered ones,
// each with that subset as `types` (indices into USGS_OBS_TYPES).
export function shownSites() {
  const masks = filteredMasks();
  if (!masks) return [];
  const shown = shownTypes();
  const out = [];
  getCatalog().sites.forEach((site, i) => {
    const types = shown.filter((t) => masks[i] & (1 << t));
    if (types.length) out.push({ site, types });
  });
  return out;
}

// The shown sites' numbers grouped by the colour their dot takes, as
// [{ color, nos }] (no empty groups), for styling the run's gages
// (map/gages.js) like the catalog dots. Null before the catalog has loaded.
let groupCache = { masks: null, key: "", groups: null };
export function shownSiteGroups() {
  const masks = filteredMasks();
  if (!masks) return null;
  const shown = shownTypes();
  const key = shown.join(",");
  if (groupCache.masks === masks && groupCache.key === key) return groupCache.groups;
  const byType = new Map(shown.map((t) => [t, []]));
  const seen = new Set(); // match rejects repeated labels
  getCatalog().sites.forEach((site, i) => {
    const t = shown.find((t) => masks[i] & (1 << t));
    if (t === undefined || seen.has(site.no)) return;
    seen.add(site.no);
    byType.get(t).push(site.no);
  });
  const groups = [...byType]
    .filter(([, nos]) => nos.length)
    .map(([t, nos]) => ({ color: USGS_OBS_TYPES[t].color, nos }));
  groupCache = { masks, key, groups };
  return groups;
}

// ---- Expressions ----------------------------------------------------------

// Bit `i` of the site's filtered mask (MapLibre expressions have no bitwise ops).
function hasType(i) {
  return ["==", ["%", ["floor", ["/", ["get", "f"], 2 ** i]], 2], 1];
}

function shownTypes() {
  return USGS_OBS_TYPES.map((_, i) => i).filter(isTypeShown);
}

export function siteFilter() {
  const shown = shownTypes();
  return shown.length ? ["any", ...shown.map(hasType)] : HIDDEN_FILTER;
}

// The colour of the first shown type the site has (types are in priority
// order), so hiding "Discharge" recolours discharge gages by what's left.
function siteColor() {
  const cases = shownTypes().flatMap((i) => [hasType(i), USGS_OBS_TYPES[i].color]);
  return cases.length ? ["case", ...cases, "#888888"] : "#888888";
}

function applyStyle() {
  if (!ctx) return;
  const filter = siteFilter();
  setProp(SITES_LAYER, "filter", null, filter);
  setProp(SITES_LABEL_LAYER, "filter", null, filter);
  setProp(SITES_LAYER, "paint", "circle-color", siteColor());
}

// ---- Data -----------------------------------------------------------------

function toGeoJSON(catalog, masks) {
  return {
    type: "FeatureCollection",
    features: catalog.sites.map((s, i) => ({
      type: "Feature",
      properties: { id: s.id, no: s.no, f: masks[i] },
      geometry: { type: "Point", coordinates: [s.lon, s.lat] },
    })),
  };
}

// Reset the source when the catalog or the period settings have changed
// since it was last set. The spec keeps the data too, so the host's re-add
// after a style switch brings the sites back.
let installedFor = null;
function applyData() {
  const catalog = getCatalog();
  if (!ctx || !catalog) return;
  const masks = filteredMasks();
  if (installedFor === masks) return;
  installedFor = masks;
  sourceSpec.data = toGeoJSON(catalog, masks);
  ctx.map.getSource(SITES_SOURCE)?.setData(sourceSpec.data);
  applyStyle();
}

// ---- Layers, entries, hover and click ---------------------------------------

let ctx = null;
const specs = new Map(); // layer id -> spec (the host re-adds from these)
const sourceSpec = {
  type: "geojson",
  data: { type: "FeatureCollection", features: [] },
  // So hover feature-state can target one site by its monitoring-location id.
  promoteId: "id",
};

// A layer's paint / layout / filter, in its spec and on the map.
function setProp(id, kind, prop, value) {
  const spec = specs.get(id);
  if (kind === "filter") spec.filter = value;
  else spec[kind][prop] = value;
  const map = ctx.map;
  if (!map.getLayer(id)) return;
  if (kind === "paint") map.setPaintProperty(id, prop, value);
  else if (kind === "layout") map.setLayoutProperty(id, prop, value);
  else map.setFilter(id, value);
}

function add(spec, slot) {
  specs.set(spec.id, spec);
  ctx.layers.add(spec, slot);
}

let sitesEntry = null;
let labelsEntry = null;

// Labels only draw while the sites do.
function applyVisibility() {
  const vis = (on) => (on ? "visible" : "none");
  setProp(SITES_LAYER, "layout", "visibility", vis(sitesEntry.visible));
  setProp(SITES_LABEL_LAYER, "layout", "visibility", vis(sitesEntry.visible && labelsEntry.visible));
}

// What the core's gage hover keys its feature-state on: the same object for
// every site, as it compares targets by identity.
const SITE_FEATURE = { source: SITES_SOURCE };

export function setupSites(c) {
  ctx = c;
  ctx.layers.addSource(SITES_SOURCE, sourceSpec);
  // Coloured by observation type; filter and colour follow the panel.
  add(
    {
      id: SITES_LAYER,
      type: "circle",
      source: SITES_SOURCE,
      filter: HIDDEN_FILTER,
      layout: { visibility: "none" },
      paint: {
        "circle-radius": { stops: [[3, 2.5], [8, 4], [12, 6]] },
        "circle-color": "#888888",
        "circle-stroke-color": ["case", ["boolean", ["feature-state", "hover"], false], "#00d4ff", "#ffffff"],
        "circle-stroke-width": ["case", ["boolean", ["feature-state", "hover"], false], 3, 0.75],
      },
    },
    "points",
  );
  // The site number beside each dot, close in; filtered with the dots.
  add(
    {
      id: SITES_LABEL_LAYER,
      type: "symbol",
      source: SITES_SOURCE,
      minzoom: 8,
      filter: HIDDEN_FILTER,
      layout: {
        visibility: "none",
        "text-field": ["get", "no"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 11,
        "text-variable-anchor": ["left", "right", "top", "bottom"],
        "text-radial-offset": 0.8,
        "text-justify": "auto",
      },
      paint: { "text-color": "#1a1a2e", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
    },
    "point-labels",
  );

  sitesEntry = ctx.layers.entry({
    id: "sites",
    label: "Sites",
    default: true,
    withPanel: true,
    show: applyVisibility,
    hide: applyVisibility,
  });
  labelsEntry = ctx.layers.entry({
    id: "labels",
    label: "Site labels",
    available: () => sitesEntry.visible,
    hint: "Show the sites first",
    show: applyVisibility,
    hide: applyVisibility,
  });

  // The run's gage dot over a site owns the hover and click (it can open
  // the hydrograph); no reach or catchment panel opens under a site.
  ctx.clicks.own(SITES_LAYER);
  ctx.onMap("mousemove", SITES_LAYER, (e) => {
    const f = e.features?.[0];
    if (!f || runGageAt(e.point)) return;
    hoverGage({ target: SITE_FEATURE, id: f.id }, f.properties.id, null, e.point);
  });
  ctx.onMap("mouseleave", SITES_LAYER, () => leaveGageHover(SITE_FEATURE));
  ctx.onMap("click", SITES_LAYER, (e) => {
    const f = e.features?.[0];
    if (f && !runGageAt(e.point)) showSiteInfo(f.properties.id);
  });

  onCatalogChange(applyData);
  applyData();
  applyStyle();
}
