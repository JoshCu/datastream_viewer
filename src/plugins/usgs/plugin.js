// ====================================================================
// The USGS plugin: its panel, the catalog's load, its service and its
// search provider.
//
// The panel: the catalog's load status, and show/hide per
// observation type (with each type's colour and site count), and which
// series count: a period (reporting recently / any time / a date range), a
// minimum record length, a drainage-area range, the dams setting (just
// below a dam / not / no dams upstream) and the routing network, plus
// copying/saving the shown sites as a table and their density heatmap. The
// layers themselves are sites.js and density.js.
//
// The service (the core's peekPlugin("usgs")): meta(id), the site in the
// gage tooltip's shape; site(id), the catalog entry ({ lon, lat, … });
// siteGroups(), the shown sites by colour for the run's gages; showSite(id),
// the station panel; onChange(fn), for the catalog and the panel's filter.
// ====================================================================
import { OBS_TYPES as USGS_OBS_TYPES, ACTIVE_WINDOW_MS as USGS_ACTIVE_WINDOW_MS } from "./constants.js";
import {
  onCatalogChange,
  getCatalog,
  catalogStatus,
  catalogMeta,
  loadUsgsCatalog,
  setupCatalog,
} from "./catalog.js";
import {
  isTypeShown,
  periodSettings,
  filteredMasks,
  shownSites,
  shownSiteGroups,
  setTypeShown,
  setAllTypesShown,
  setPeriod,
  onSiteFilterChange,
  setupSites,
} from "./sites.js";
import { MAX_BELOW_MI, damBelowMi, hasNoDams } from "./dams.js";
import {
  DENSITY_RAMP,
  densitySettings,
  loneSitePeak,
  setDensity,
  densityEntry,
  setupDensity,
} from "./density.js";
import { showSiteInfo } from "./info.js";
import { searchProvider } from "./search.js";
import { colormapGradient } from "../../color/colormaps.js";
import { setStatus } from "../../ui/panels.js";

const $ = (id) => document.getElementById(id);

const rows = []; // per type: { checkbox, count }

export default function setup(ctx) {
  setupCatalog(ctx);
  setupSites(ctx); // entries in menu order: Sites, Site labels, then Density
  setupDensity(ctx);
  setupPanel(ctx);
  ctx.search.add(searchProvider);
  // Instant from IndexedDB after the first visit, ~6 MB from the API (in a
  // worker) when missing or a day old; after the map's first tiles.
  if (ctx.map.loaded()) loadUsgsCatalog();
  else ctx.map.once("idle", () => loadUsgsCatalog());

  const listeners = new Set();
  const changed = () => listeners.forEach((fn) => fn());
  onCatalogChange(changed);
  onSiteFilterChange(changed);
  return {
    service: {
      meta: catalogMeta,
      site: (id) => getCatalog()?.byId.get(id) ?? null,
      siteGroups: shownSiteGroups,
      showSite: showSiteInfo,
      onChange(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
  };
}

let root = null; // the panel; gone from the page once the plugin is off

function setupPanel(ctx) {
  root = ctx.root;
  const days = Math.round(USGS_ACTIVE_WINDOW_MS / 86400000);
  $("usgsRecentOption").textContent = `Reporting in the last ${days} days`;

  const list = $("usgsTypes");
  USGS_OBS_TYPES.forEach((type, i) => {
    const label = document.createElement("label");
    label.className = "usgs-type";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.addEventListener("change", () => setTypeShown(i, checkbox.checked));
    const swatch = document.createElement("span");
    swatch.className = "usgs-swatch";
    swatch.style.background = type.color;
    const name = document.createElement("span");
    name.className = "usgs-type-name";
    name.textContent = type.label;
    const count = document.createElement("span");
    count.className = "usgs-type-count";
    label.append(checkbox, swatch, name, count);
    list.append(label);
    rows.push({ checkbox, count });
  });

  $("usgsPeriod").addEventListener("change", (e) => setPeriod({ period: e.target.value }));
  $("usgsFrom").addEventListener("change", (e) => setPeriod({ from: e.target.value }));
  $("usgsTo").addEventListener("change", (e) => setPeriod({ to: e.target.value }));
  $("usgsCover").addEventListener("change", (e) => setPeriod({ cover: e.target.checked }));
  $("usgsMinYears").addEventListener("change", (e) => setPeriod({ minYears: e.target.value }));
  $("usgsMinArea").addEventListener("change", (e) => setPeriod({ minArea: e.target.value }));
  $("usgsMaxArea").addEventListener("change", (e) => setPeriod({ maxArea: e.target.value }));
  $("usgsDams").addEventListener("change", (e) => setPeriod({ dams: e.target.value }));
  $("usgsBelowMi").addEventListener("change", (e) => setPeriod({ belowMi: e.target.value }));
  $("usgsBelowMi").max = MAX_BELOW_MI;
  $("usgsNetwork").addEventListener("change", (e) => setPeriod({ network: e.target.value }));
  $("usgsDensityOn").addEventListener("change", (e) => {
    densityEntry().setByUser(e.target.checked);
  });
  $("usgsDensityRadius").addEventListener("change", (e) => {
    setDensity({ radiusKm: Number(e.target.value) });
    syncDensity();
  });
  $("usgsDensityMax").addEventListener("change", (e) => {
    setDensity({ maxPer1000: Number(e.target.value) });
    syncDensity();
  });
  $("usgsDensityBar").style.background = colormapGradient(DENSITY_RAMP);
  $("usgsCopyBtn").addEventListener("click", copyList);
  $("usgsSaveBtn").addEventListener("click", saveList);
  $("usgsAllBtn").addEventListener("click", () => setAllTypesShown(true));
  $("usgsNoneBtn").addEventListener("click", () => setAllTypesShown(false));
  $("usgsRefreshBtn").addEventListener("click", () => loadUsgsCatalog({ force: true }));

  onSiteFilterChange(sync);
  onCatalogChange((_, status) => {
    if (!root.isConnected) return;
    setStatus(status.kind, status.text, "usgs");
    $("usgsRefreshBtn").disabled = status.kind === "loading";
    sync();
  });
  const { kind, text } = catalogStatus();
  if (text) setStatus(kind, text, "usgs");
  sync();
  densityEntry().onChange(syncDensity);
  syncDensity();
}

function syncDensity() {
  if (!root?.isConnected) return;
  const on = densityEntry().visible;
  const { radiusKm, maxPer1000 } = densitySettings();
  $("usgsDensityOn").checked = on;
  $("usgsDensityControls").hidden = !on;
  $("usgsDensityRadius").value = radiusKm;
  $("usgsDensityMax").value = maxPer1000;
  $("usgsDensityMid").textContent = maxPer1000 / 2;
  $("usgsDensityTop").textContent = `${maxPer1000}+`;
  $("usgsDensityLone").textContent = `A lone site peaks at ${loneSitePeak(radiusKm)}`;
}

function sync() {
  if (!root?.isConnected) return;
  const { period, from, to, cover, minYears, minArea, maxArea, dams, belowMi, network } = periodSettings();
  $("usgsPeriod").value = period;
  $("usgsRange").hidden = period !== "range";
  $("usgsFrom").value = from;
  $("usgsTo").value = to;
  $("usgsCover").checked = cover;
  $("usgsMinYears").value = minYears || "";
  $("usgsMinArea").value = minArea ?? "";
  $("usgsMaxArea").value = maxArea ?? "";
  $("usgsDams").value = dams;
  $("usgsBelowRow").hidden = dams !== "below" && dams !== "notBelow";
  $("usgsBelowMi").value = belowMi;
  $("usgsNetwork").value = network;

  const masks = filteredMasks();
  const counts = new Array(USGS_OBS_TYPES.length).fill(0);
  let shownTypes = 0;
  rows.forEach((_, i) => {
    if (isTypeShown(i)) shownTypes |= 1 << i;
  });
  let shown = 0;
  for (const mask of masks ?? []) {
    for (let i = 0; i < counts.length; i++) if (mask & (1 << i)) counts[i]++;
    if (mask & shownTypes) shown++;
  }
  rows.forEach(({ checkbox, count }, i) => {
    checkbox.checked = isTypeShown(i);
    count.textContent = masks ? counts[i].toLocaleString() : "";
  });
  $("usgsShown").textContent = masks ? `${shown.toLocaleString()} sites shown` : "";
  $("usgsCopyBtn").disabled = $("usgsSaveBtn").disabled = !shown;
}

// ---- Export ---------------------------------------------------------------

const COLUMNS = [
  "site_id", "site_no", "name", "state", "site_type",
  "latitude", "longitude", "drainage_area_mi2", "types",
  "below_dam_mi", "no_dams_upstream",
];

// The shown sites as rows of strings, header first.
function listRows() {
  const rows = [COLUMNS];
  for (const { site, types } of shownSites()) {
    rows.push([
      site.id,
      site.no,
      site.name,
      site.state,
      site.siteType ?? "",
      String(site.lat),
      String(site.lon),
      site.area == null ? "" : String(site.area),
      types.map((t) => USGS_OBS_TYPES[t].label).join("; "),
      String(damBelowMi(site.no) ?? ""),
      hasNoDams(site.no) ? "yes" : "",
    ]);
  }
  return rows;
}

function csvField(v) {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

// Briefly replace the "N sites shown" line with a result.
let flashTimer = 0;
function flash(text) {
  $("usgsShown").textContent = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(sync, 2000);
}

// Tab-separated, so it pastes into spreadsheet columns.
async function copyList() {
  const rows = listRows();
  const text = rows.map((r) => r.map((v) => v.replace(/[\t\r\n]/g, " ")).join("\t")).join("\n");
  try {
    await navigator.clipboard.writeText(text);
    flash(`Copied ${(rows.length - 1).toLocaleString()} sites`);
  } catch (err) {
    flash(`Copy failed: ${err.message}`);
  }
}

function saveList() {
  const rows = listRows();
  const csv = rows.map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `usgs-sites-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  flash(`Saved ${(rows.length - 1).toLocaleString()} sites`);
}
