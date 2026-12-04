// ====================================================================
// Hydrograph dock: an interactive D3 time-series panel for one place (a
// reach, its catchment, a gage), as a stack of plots on one time axis.
//
// What's charted comes from **providers** (addHydrographProvider; plugins
// through ctx.hydrograph): the loaded runs and USGS observations (the core's,
// ui/hydrocore.js), the NWM retrospective, rain at the point and forcings.
// A provider gives series for the target, each on a **plot**: "main" (the
// run variable, with metrics and A/B compare, the A − B strip under it) or
// one defined with defineHydrographPlot (its own y axis and units, above or
// below main). A provider may also have a side-panel section (its load
// controls), rebuilt for each target.
//
//   - legend click toggles a line; shift/ctrl-click isolates it
//   - wheel zooms time around the cursor, drag selects a range to zoom to,
//     shift-drag (or horizontal scroll) pans, double-click resets
//   - hover shows a crosshair + tooltip of every visible line at that time;
//     a plain click seeks the map to that timestep
//   - Measure: click two points; the tooltip reads Δ value and Δ time from
//     the first, and the second leaves a labelled right triangle (Esc clears)
//   - side panel: skill scores of every run against the reference series
//     (USGS observations), and an A-vs-B compare (either may be the
//     observations) with an optional A − B diff strip under the main plot
//
// All metrics are computed over the visible time window, so zooming in on
// an event scores just that event. The y axis also auto-fits the window.
// d3 is a global provided by the CDN <script> in index.html.
// ====================================================================
import { map, state } from "../state.js";
import { CURRENT_TIME_COLOR, REACH_SETS, reachSetOf } from "../config.js";
import { variableInfo } from "../data/access.js";
import { displayUnits, onFlowUnitsChange, toDisplayValues } from "../units.js";
import { colormapColors } from "../color/colormaps.js";
import { listSources } from "../data/sources.js";
import { setTimeIndex } from "./time.js";
import { axisIsAbsolute, onTimelineChange, playheadTime, seekTimeline } from "./timeline.js";
import { fetchGageMeta } from "../data/usgs.js";
import { alignSeries, differenceSeries, computeMetrics, medianStep } from "../data/metrics.js";

const DAY_MS = 24 * 3600 * 1000;
const MARGIN = { top: 10, right: 16, bottom: 24, left: 60 };
const MARGIN_RIGHT_AXIS = 56; // the right margin when a plot has a second axis
const PLOT_GAP = 16; // vertical space between stacked plots (and the diff strip)
// Above/below main, the plots share at most this much of the height (all of
// it when main has nothing to show); one alone takes its own `height`.
const MAX_STACK_SHARE = 0.65;
const MIN_SPAN_MS = 30 * 60 * 1000;
const MIN_DOCK_PX = 220;
const METRICS_DEBOUNCE_MS = 120;
// The diff strip's A above B / A below B fills come from the chosen diff
// colour map at render time, so the strip and the map can't drift apart.
// DIFF_LINE_COLOR matches .hydro-key.diff / .hydro-diff-line in main.css.
const DIFF_LINE_COLOR = "#c3cad3";

// ---- Plots and providers ----------------------------------------------

// id -> { id, label, units, kind, position: "above" | "below", height, order }.
// "main" is the run variable's plot, whose units are the variable's.
const plots = new Map([["main", { id: "main", label: "", units: null, kind: "line", position: "main", height: 0, order: 0 }]]);
const providers = []; // sorted by `order`

// A plot providers put series on (by id). Defining one that exists returns
// it; different units are an error.
export function defineHydrographPlot(spec) {
  const have = plots.get(spec.id);
  if (have) {
    if (spec.units && have.units && spec.units !== have.units) {
      throw new Error(`Hydrograph plot ${spec.id} is in ${have.units}, not ${spec.units}`);
    }
    return have;
  }
  if (!spec.units) throw new Error(`Hydrograph plot ${spec.id} needs units`);
  const plot = { kind: "line", position: "above", height: 0.24, label: spec.id, ...spec, order: plots.size };
  plots.set(plot.id, plot);
  return plot;
}

// { id, order, applies(target), series(target, ctx) -> series[] | Promise,
//   section?: { title, build(el, target, api) }, emptyHint? }. Returns a
// remover. ctx: { variable, window(), status(text), current() }. A series:
// { key, label, plot = "main", times, values, units?, kind?, color, dashed,
//   reference }.
export function addHydrographProvider(provider) {
  const p = { order: 50, applies: () => true, ...provider };
  providers.push(p);
  providers.sort((a, b) => a.order - b.order);
  refreshHydrograph();
  return () => {
    const i = providers.indexOf(p);
    if (i < 0) return;
    providers.splice(i, 1);
    sections.get(p)?.el.remove();
    sections.delete(p);
    statuses.delete(p.id);
    refreshHydrograph();
  };
}

// Something a provider charts changed: ask every provider again (and show
// or hide sections whose applies() changed). `fit` resets the zoom;
// `sections` rebuilds every section (what they offer changed).
export function refreshHydrograph({ fit = false, sections: all = false } = {}) {
  if (!view.target) return;
  if (fit) view.domain = null;
  rebuild();
  syncSections({ rebuild: all });
}

const targetListeners = new Set();
// fn(target | null) when the dock opens on a place or closes.
export function onHydrographTarget(fn) {
  targetListeners.add(fn);
  return () => targetListeners.delete(fn);
}
const emitTarget = () => targetListeners.forEach((fn) => fn(view.target));

const applies = (p) => {
  try {
    return !!view.target && p.applies(view.target);
  } catch (err) {
    console.error(`Hydrograph provider ${p.id}:`, err);
    return false;
  }
};

const view = {
  // { reachId, reaches, catId, site, lonLat }: reaches is a REACH_SETS key;
  // catId the hydrofabric catchment (cat-N's N) when there is one.
  target: null,
  variable: "flow",
  // Main-plot series: [{ key, label, plot, kind, color, dashed, reference,
  // times, values, raw, step }] (values in display units, raw as loaded).
  series: [],
  extra: [], // series on the other plots, the same shape (values as given)
  hidden: new Set(),
  full: null, // [t0, t1] extent of every series (ms)
  domain: null, // zoomed x-domain (ms)
  logY: false,
  compareA: null,
  compareB: null,
  compareTouched: false, // user picked A/B, so don't re-default when obs lands
  showDiff: false,
  diff: null, // { times, values } of A − B when showDiff
  // Measure tool: points in data space ({ t, v }), so they survive zoom/pan.
  measure: { on: false, a: null, b: null },
};

const statuses = new Map(); // provider id -> its status line text
const sections = new Map(); // provider -> { el, body, target, variable }

let els = null; // cached DOM refs
let chart = null; // d3 selections for the SVG skeleton
let geom = null; // scales + sizes from the last render, for pointer handlers
let hoverPx = null; // pointer x within the plot, or null
let hoverPy = null; // pointer y within the plot, for the measure tool
let drag = null; // { mode: "brush"|"pan", x0, x1, domain0 }
let requestSeq = 0; // guards async provider series against a newer rebuild
let renderQueued = false;
let metricsTimer = null;

const fmtTime = d3.utcFormat("%Y-%m-%d %H:%M UTC");
const fmtShortTime = d3.utcFormat("%m-%d %H:%M");
const fmtSI = d3.format(".3~s");
const fmtNum = d3.format(",.4~r");
const fmtHour = d3.utcFormat("%H:%M");
const fmtDay = d3.utcFormat("%b %d");

// Readouts (tooltip, error metrics): full digits up to the millions.
function fmtValue(v) {
  if (!Number.isFinite(v)) return "–";
  return Math.abs(v) >= 1e6 ? fmtSI(v) : fmtNum(v);
}

// Axis ticks: SI-abbreviated sooner so the y axis stays narrow.
function fmtTick(v) {
  return Math.abs(v) >= 1e4 ? fmtSI(v) : fmtNum(v);
}

// 24-hour clock, with the date at each midnight.
function fmtTimeTick(d) {
  return (d3.utcDay(d) < d ? fmtHour : fmtDay)(d);
}

// Skill scores are ~[-1, 1] when a run is any good; a hopeless one can run
// to -1e11, which is abbreviated so it doesn't blow out the table.
function fmtScore(v, digits = 2) {
  if (!Number.isFinite(v)) return "–";
  return Math.abs(v) < 100 ? v.toFixed(digits) : fmtSI(v);
}

// ---- Setup -----------------------------------------------------------

export function setupHydrograph() {
  const $ = (id) => document.getElementById(id);
  els = {
    dock: $("hydro-dock"),
    title: $("hydro-title"),
    subtitle: $("hydro-subtitle"),
    legend: $("hydro-legend"),
    chart: $("hydro-chart"),
    empty: $("hydro-empty"),
    tooltip: $("hydro-tooltip"),
    status: $("hydro-status"),
    logBtn: $("hydro-log"),
    measureBtn: $("hydro-measure"),
    resetBtn: $("hydro-reset"),
    sections: $("hydro-sections"),
    obsSection: $("hydro-obs-section"),
    obsTable: $("hydro-obs-table"),
    window: $("hydro-window"),
    compareSection: $("hydro-compare-section"),
    compareHint: $("hydro-compare-hint"),
    selectA: $("hydro-compare-a"),
    selectB: $("hydro-compare-b"),
    diffToggle: $("hydro-diff-toggle"),
    compareTable: $("hydro-compare-table"),
  };

  buildSkeleton();

  $("hydro-close").addEventListener("click", closeHydrograph);
  $("hydro-fullscreen").addEventListener("click", () => setFullscreen(!isFullscreen()));
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (view.measure.a) clearMeasure();
    else if (isFullscreen()) setFullscreen(false);
  });
  els.measureBtn.addEventListener("click", () => setMeasuring(!view.measure.on));
  els.resetBtn.addEventListener("click", resetZoom);
  els.logBtn.addEventListener("click", () => {
    view.logY = !view.logY;
    els.logBtn.classList.toggle("active", view.logY);
    scheduleRender();
  });
  els.dock.querySelectorAll(".hydro-var-btn").forEach((btn) =>
    btn.addEventListener("click", () => {
      if (btn.dataset.var === view.variable) return;
      view.variable = btn.dataset.var;
      rebuild();
      syncSections({ rebuild: true });
    }),
  );

  // Picking A/B and swapping them differ only in how the pair is set.
  const applyCompare = () => {
    view.compareTouched = true;
    updateDiff();
    renderCompareControls();
    scheduleRender();
    scheduleMetrics();
  };
  const onPick = () => {
    view.compareA = els.selectA.value || null;
    view.compareB = els.selectB.value || null;
    applyCompare();
  };
  els.selectA.addEventListener("change", onPick);
  els.selectB.addEventListener("change", onPick);
  $("hydro-swap").addEventListener("click", () => {
    [view.compareA, view.compareB] = [view.compareB, view.compareA];
    applyCompare();
  });
  els.diffToggle.addEventListener("change", () => {
    view.showDiff = els.diffToggle.checked;
    updateDiff();
    scheduleRender();
  });

  // The forcing clock moves the playhead with no run loaded.
  onTimelineChange(updateHydrographCursor);
  setupResizeHandle($("hydro-resize"));
  new ResizeObserver(scheduleRender).observe(els.chart);
}

function buildSkeleton() {
  const svg = d3.select(els.chart).append("svg").attr("class", "hydro-svg");
  const defs = svg.append("defs");
  const clipMain = defs.append("clipPath").attr("id", "hydro-clip-main").append("rect");
  const clipDiff = defs.append("clipPath").attr("id", "hydro-clip-diff").append("rect");
  const root = svg.append("g").attr("transform", `translate(${MARGIN.left},${MARGIN.top})`);

  const main = root.append("g").attr("class", "hydro-plot");
  const mainGrid = main.append("g").attr("class", "hydro-axis hydro-axis-y");
  const mainLabel = main.append("text").attr("class", "hydro-axis-title");
  const mainLines = main.append("g").attr("clip-path", "url(#hydro-clip-main)");
  const mainNow = main.append("line").attr("class", "hydro-now");

  const diff = root.append("g").attr("class", "hydro-plot");
  const diffGrid = diff.append("g").attr("class", "hydro-axis hydro-axis-y");
  const diffLabel = diff.append("text").attr("class", "hydro-axis-title");
  const diffBody = diff.append("g").attr("clip-path", "url(#hydro-clip-diff)");
  const diffPos = diffBody.append("path").attr("fill-opacity", 0.35);
  const diffNeg = diffBody.append("path").attr("fill-opacity", 0.35);
  const diffZero = diffBody.append("line").attr("class", "hydro-zero");
  const diffLine = diffBody.append("path").attr("class", "hydro-diff-line");
  const diffNow = diff.append("line").attr("class", "hydro-now");

  // The other plots' groups are made as plots first show (plotEls).
  const plotLayer = root.append("g");

  const xAxis = root.append("g").attr("class", "hydro-axis hydro-axis-x");

  const hover = root.append("g").attr("class", "hydro-hover").style("display", "none");
  const crosshair = hover.append("line").attr("class", "hydro-crosshair");
  const dots = hover.append("g");
  const measure = root.append("g").attr("class", "hydro-measure").style("display", "none");
  const measureLegs = measure.append("path").attr("class", "hydro-measure-leg");
  const measureHyp = measure.append("line").attr("class", "hydro-measure-hyp");
  const measurePts = measure.append("g");
  const measureDt = measure.append("text").attr("class", "hydro-measure-label").attr("text-anchor", "middle");
  const measureDv = measure.append("text").attr("class", "hydro-measure-label");
  const brush = root.append("rect").attr("class", "hydro-brush").style("display", "none");
  const hit = root.append("rect").attr("class", "hydro-hit");

  chart = {
    svg, defs, root, clipMain, clipDiff, main, mainGrid, mainLabel, mainLines, mainNow,
    diff, diffGrid, diffLabel, diffPos, diffNeg, diffZero, diffLine, diffNow,
    plotLayer, plotEls: new Map(),
    xAxis, hover, crosshair, dots, brush, hit,
    measure, measureLegs, measureHyp, measurePts, measureDt, measureDv,
  };

  hit
    .on("pointerdown", onPointerDown)
    .on("pointermove", onPointerMove)
    .on("pointerup", onPointerUp)
    .on("pointerleave", () => {
      if (!drag) {
        hoverPx = hoverPy = null;
        scheduleHover();
      }
    })
    .on("dblclick", resetZoom);
  svg.node().addEventListener("wheel", onWheel, { passive: false });
}

// A plot's SVG group, made the first time it shows.
function plotEl(plot) {
  let el = chart.plotEls.get(plot.id);
  if (el) return el;
  const clipId = `hydro-clip-plot-${chart.plotEls.size}`;
  const g = chart.plotLayer.append("g").attr("class", "hydro-plot");
  el = {
    g,
    grid: g.append("g").attr("class", "hydro-axis hydro-axis-y"),
    gridR: g.append("g").attr("class", "hydro-axis hydro-axis-y"),
    label: g.append("text").attr("class", "hydro-axis-title"),
    labelR: g.append("text").attr("class", "hydro-axis-title"),
    clip: chart.defs.append("clipPath").attr("id", clipId).append("rect"),
    body: g.append("g").attr("clip-path", `url(#${clipId})`),
    now: g.append("line").attr("class", "hydro-now"),
  };
  chart.plotEls.set(plot.id, el);
  return el;
}

// ---- Open / close ----------------------------------------------------

// Chart one place from every provider that applies: a reach (`reachId` on
// network `reaches`), with `site` (a USGS site number) for a gage, `catId`
// for a hydrofabric catchment (it defaults to the reach's: cat-N drains to
// wb-N) and `lonLat` if known.
export function openHydrograph({ reachId, site = null, reaches, catId, lonLat = null, title = null, from = null }) {
  reaches ??= reachSetOf(state.data).key;
  view.target = {
    reachId,
    reaches,
    site,
    catId: catId ?? (reaches === "hydrofabric" ? reachId : null),
    lonLat,
    from, // "catchment" when a catchment was clicked
  };
  view.variable = site ? "flow" : state.variable;
  view.hidden.clear();
  view.domain = null;
  view.compareA = view.compareB = null;
  view.compareTouched = false;
  view.showDiff = false;
  els.diffToggle.checked = false;
  hoverPx = hoverPy = null;
  view.measure.a = view.measure.b = null;

  // The reach's name on its network (wb-N or COMID N).
  const reachName = targetLabel();
  els.title.textContent = title ?? (site ? `USGS-${site}` : reachName);
  els.subtitle.textContent = site || title ? reachName : "";
  if (site) {
    fetchGageMeta(site)
      .then((meta) => {
        if (view.target?.reachId !== reachId || !meta.name) return;
        els.subtitle.textContent = `${meta.name} · ${reachName}`;
      })
      .catch(() => {});
  }

  els.dock.classList.add("visible");
  document.body.classList.add("hydro-open");
  // Series first: a section may default to what's charted.
  rebuild();
  syncSections({ rebuild: true });
  emitTarget();
}

// A catchment (cat-N, numeric) and its flowpath: the same target as
// clicking wb-N, opened from the catchment, so forcings show by default.
export function openCatchmentHydrograph(catId, lonLat = null) {
  openHydrograph({ reachId: catId, reaches: "hydrofabric", catId, lonLat, title: `cat-${catId}`, from: "catchment" });
}

// The target, for a provider outside a series() or section call.
export const hydrographTarget = () => view.target;

function targetLabel() {
  const set = REACH_SETS[view.target?.reaches] ?? reachSetOf(state.data);
  return set.label(view.target.reachId, targetDataset());
}

const reachKey = (data) => reachSetOf(data).key;

// A loaded run on the target's network: what labels its reach and variable.
function targetDataset() {
  if (state.data && reachKey(state.data) === view.target?.reaches) return state.data;
  return listSources().find((s) => reachKey(s.dataset) === view.target?.reaches)?.dataset ?? null;
}

function targetVariableInfo() {
  return variableInfo(view.variable, targetDataset());
}

// Main-plot values are in display units (ft³/s when chosen); the loaded
// values stay on `raw`, so a units switch rescales without refetching.
function displaySeries(s) {
  const raw = s.raw ?? s.values;
  return { ...s, raw, values: toDisplayValues(raw, targetVariableInfo().units) };
}

onFlowUnitsChange(() => {
  if (!view.target) return;
  view.series = view.series.map(displaySeries);
  refreshAll();
});

export function closeHydrograph() {
  view.target = null;
  requestSeq++;
  setFullscreen(false);
  els.dock.classList.remove("visible");
  document.body.classList.remove("hydro-open");
  emitTarget();
}

// Fullscreen fills the whole window (over the sidebar and map) so long
// records and the metrics side panel get room; the chart re-fits itself via
// its ResizeObserver.
function isFullscreen() {
  return els.dock.classList.contains("fullscreen");
}

function setFullscreen(on) {
  els.dock.classList.toggle("fullscreen", on);
  const btn = document.getElementById("hydro-fullscreen");
  btn.setAttribute("aria-pressed", String(on));
  btn.title = on ? "Exit fullscreen (Esc)" : "Fullscreen (Esc to exit)";
}

// Current-timestep marker follows the map's time slider (called from ui/time.js).
export function updateHydrographCursor() {
  if (view.target && geom) drawNowMarker();
}

// ---- Provider sections -------------------------------------------------

// [lon, lat] for the target: as given, else the middle of the reach's
// geometry in the loaded tiles, else its gage's location. Null if none.
async function targetPoint(target) {
  if (target.lonLat) return target.lonLat;
  const { reachId, site, reaches } = target;
  const set = REACH_SETS[reaches];
  if (set?.feature) {
    const { source, sourceLayer } = set.feature;
    const [f] = map.querySourceFeatures(source, { sourceLayer, filter: ["==", ["id"], reachId] });
    if (f) {
      const lines = f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.coordinates;
      const line = lines[Math.floor(lines.length / 2)];
      return line[Math.floor(line.length / 2)];
    }
  }
  return site ? ((await fetchGageMeta(site).catch(() => null))?.lonLat ?? null) : null;
}

// What a provider's section gets to work with.
function sectionApi(p) {
  return {
    update: (opts) => refreshHydrograph(opts),
    status: (text) => setStatus(p.id, text),
    // The chart's visible window, else everything charted ([t0, t1] ms).
    window: () => view.domain ?? view.full,
    variable: () => view.variable,
    point: () => (view.target ? targetPoint(view.target) : Promise.resolve(null)),
    current: (target) => view.target === target,
  };
}

// Show the sections of the providers that apply, in their order. A section
// is built afresh for a new target (or variable, with `rebuild`), and kept
// as it is otherwise, so its inputs survive an update.
function syncSections({ rebuild = false } = {}) {
  const shown = [];
  for (const p of providers) {
    if (!p.section) continue;
    let sec = sections.get(p);
    if (!applies(p)) {
      sec?.el.remove();
      sections.delete(p);
      continue;
    }
    if (!sec || rebuild || sec.target !== view.target) {
      sec?.el.remove();
      const el = document.createElement("div");
      el.className = "hydro-section";
      const title = document.createElement("div");
      title.className = "hydro-section-title";
      title.textContent = p.section.title;
      const body = document.createElement("div");
      el.append(title, body);
      sec = { el, target: view.target };
      sections.set(p, sec);
      try {
        p.section.build(body, view.target, sectionApi(p));
      } catch (err) {
        console.error(`Hydrograph section ${p.id}:`, err);
      }
    }
    shown.push(sec.el);
  }
  els.sections.replaceChildren(...shown);
}

// ---- Series assembly -------------------------------------------------

function setStatus(id, text) {
  if (text) statuses.set(id, text);
  else statuses.delete(id);
  renderStatus();
}

// A provider's series as the chart holds them, or null if its plot is unknown.
function normalize(s, p) {
  const plot = plots.get(s.plot ?? "main");
  if (!plot) {
    console.warn(`Hydrograph provider ${p.id}: no plot "${s.plot}"`);
    return null;
  }
  const out = {
    key: s.key,
    label: s.label,
    plot: plot.id,
    kind: s.kind ?? plot.kind,
    units: plot.id === "main" ? undefined : (s.units ?? plot.units),
    color: s.color,
    dashed: !!s.dashed,
    reference: !!s.reference,
    times: s.times,
    values: s.values,
    step: medianStep(s.times),
  };
  return plot.id === "main" ? displaySeries(out) : out;
}

function addSeries(list, p) {
  for (const s of list ?? []) {
    const n = normalize(s, p);
    if (!n) continue;
    if (n.plot !== "main") view.extra.push(n);
    // References (observations) lead the legend, as the thing to beat.
    else if (n.reference) view.series.unshift(n);
    else view.series.push(n);
  }
}

// Ask every provider that applies for the target's series. Synchronous ones
// land at once, in provider order, so a later provider's window() covers
// them; promised ones as they resolve.
function rebuild() {
  if (!view.target) return;
  const seq = ++requestSeq;
  const target = view.target;
  const labelsFrom = targetDataset();
  els.dock.querySelectorAll(".hydro-var-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.var === view.variable);
    b.textContent = variableInfo(b.dataset.var, labelsFrom).label;
  });

  view.series = [];
  view.extra = [];
  statuses.clear();
  const current = () => seq === requestSeq;
  for (const p of providers) {
    if (!p.series || !applies(p)) continue;
    const ctx = {
      variable: view.variable,
      window: () => extentOf([...view.series, ...view.extra]),
      status: (text) => current() && setStatus(p.id, text),
      current,
    };
    let result;
    try {
      result = p.series(target, ctx);
    } catch (err) {
      console.error(`Hydrograph provider ${p.id}:`, err);
      continue;
    }
    if (typeof result?.then !== "function") {
      addSeries(result, p);
      continue;
    }
    result.then(
      (list) => {
        if (!current() || !list?.length) return;
        addSeries(list, p);
        view.full = extentOf([...view.series, ...view.extra]);
        clampDomain();
        refreshAll();
      },
      (err) => {
        if (!current()) return;
        console.error(`Hydrograph provider ${p.id}:`, err);
        setStatus(p.id, `${p.id}: ${err.message}`);
      },
    );
  }
  view.full = extentOf([...view.series, ...view.extra]);
  clampDomain();
  refreshAll();
}

function extentOf(series) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of series) {
    if (!s.times.length) continue;
    lo = Math.min(lo, s.times[0]);
    hi = Math.max(hi, s.times[s.times.length - 1]);
  }
  if (!Number.isFinite(lo)) return null;
  // A single timestep still needs a non-zero span to draw an axis.
  return hi > lo ? [lo, hi] : [lo - MIN_SPAN_MS, hi + MIN_SPAN_MS];
}

const byKey = (key) => view.series.find((s) => s.key === key) || null;

function refreshAll() {
  pickCompareDefaults();
  updateDiff();
  renderLegend();
  renderStatus();
  renderCompareControls();
  scheduleRender();
  scheduleMetrics();
}

// Default compare: the first run vs the reference (observations) if any,
// else the first two runs. Kept once the user picks their own pair.
function pickCompareDefaults() {
  const keys = view.series.map((s) => s.key);
  if (!keys.includes(view.compareA)) view.compareA = null;
  if (!keys.includes(view.compareB)) view.compareB = null;
  if (view.compareTouched && view.compareA && view.compareB) return;
  const models = view.series.filter((s) => !s.reference).map((s) => s.key);
  const ref = view.series.find((s) => s.reference)?.key;
  view.compareA = models[0] ?? null;
  view.compareB = ref ?? (models[1] ?? null);
}

function updateDiff() {
  const a = byKey(view.compareA);
  const b = byKey(view.compareB);
  view.diff = view.showDiff && a && b && a !== b ? differenceSeries(a, b) : null;
}

// ---- Legend, status, compare controls ---------------------------------

function renderLegend() {
  const items = view.series.map((s) => {
    const btn = document.createElement("button");
    btn.className = "hydro-legend-item" + (view.hidden.has(s.key) ? " off" : "");
    btn.title = "Click to toggle · shift-click to isolate";
    const key = document.createElement("span");
    key.className = "hydro-key" + (s.dashed ? " dashed" : "");
    key.style.setProperty("--key-color", s.color);
    const label = document.createElement("span");
    label.className = "hydro-legend-label";
    label.textContent = s.label;
    btn.append(key, label);
    btn.addEventListener("click", (e) => toggleSeries(s.key, e.shiftKey || e.ctrlKey || e.metaKey));
    return btn;
  });
  for (const st of view.extra) {
    const btn = document.createElement("button");
    btn.className = "hydro-legend-item" + (view.hidden.has(st.key) ? " off" : "");
    btn.title = "Click to toggle";
    const key = document.createElement("span");
    key.className = "hydro-key" + (st.dashed ? " dashed" : "");
    key.style.setProperty("--key-color", st.color);
    const label = document.createElement("span");
    label.className = "hydro-legend-label";
    label.textContent = st.label;
    btn.append(key, label);
    btn.addEventListener("click", () => toggleSeries(st.key, false));
    items.push(btn);
  }
  els.legend.replaceChildren(...items);

  const empty = view.series.length === 0 && !view.extra.length;
  els.empty.style.display = empty ? "" : "none";
  if (empty) {
    const hint = providers.find((p) => p.emptyHint && applies(p))?.emptyHint;
    els.empty.textContent = view.target
      ? `No loaded run contains ${targetLabel()}${hint ? `; ${hint}` : ""}`
      : "";
  }
}

// Plain click toggles one line. Isolate shows only this line, or everything
// again if it already was the only one showing.
function toggleSeries(key, isolate) {
  if (isolate) {
    const others = view.series.filter((s) => s.key !== key);
    const alreadyIsolated =
      !view.hidden.has(key) && others.every((s) => view.hidden.has(s.key));
    view.hidden.clear();
    if (!alreadyIsolated) others.forEach((s) => view.hidden.add(s.key));
  } else if (view.hidden.has(key)) {
    view.hidden.delete(key);
  } else {
    view.hidden.add(key);
  }
  renderLegend();
  scheduleRender();
  scheduleMetrics();
}

function renderStatus() {
  els.status.textContent = [...statuses.values()].join(" · ");
}

function renderCompareControls() {
  const enough = view.series.length >= 2;
  els.compareHint.style.display = enough ? "none" : "";
  els.compareSection.classList.toggle("disabled", !enough);
  for (const [select, value] of [
    [els.selectA, view.compareA],
    [els.selectB, view.compareB],
  ]) {
    const options = view.series.map((s) => {
      const opt = document.createElement("option");
      opt.value = s.key;
      opt.textContent = s.label;
      return opt;
    });
    select.replaceChildren(...options);
    select.value = value ?? "";
    select.disabled = !enough;
  }
  els.diffToggle.disabled = !enough || view.compareA === view.compareB;
}

// ---- Zoom / pan --------------------------------------------------------

// Keep the zoom window inside the data and no narrower than MIN_SPAN_MS.
function clampDomain(domain = view.domain) {
  if (!view.full) {
    view.domain = null;
    return;
  }
  const [f0, f1] = view.full;
  if (!domain) {
    view.domain = [f0, f1];
    return;
  }
  const span = Math.min(Math.max(domain[1] - domain[0], MIN_SPAN_MS), f1 - f0);
  const d0 = Math.max(f0, Math.min(domain[0], f1 - span));
  view.domain = [d0, d0 + span];
}

function setDomain(domain) {
  clampDomain(domain);
  scheduleRender();
  scheduleMetrics();
}

function resetZoom() {
  if (!view.full) return;
  setDomain(view.full.slice());
}

function onWheel(e) {
  if (!geom) return;
  e.preventDefault();
  const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const dx = e.deltaX * scale;
  const dy = e.deltaY * scale;
  const [d0, d1] = view.domain;
  const span = d1 - d0;
  // Trackpad sideways swipe (or shift+wheel) pans; vertical wheel zooms.
  if (Math.abs(dx) > Math.abs(dy) || e.shiftKey) {
    const shift = ((e.shiftKey && !dx ? dy : dx) / geom.innerW) * span;
    setDomain([d0 + shift, d1 + shift]);
    return;
  }
  const [mx] = d3.pointer(e, chart.root.node());
  const t = geom.x.invert(Math.max(0, Math.min(geom.innerW, mx))).getTime();
  const k = Math.exp(dy * 0.002);
  setDomain([t - (t - d0) * k, t + (d1 - t) * k]);
}

function onPointerDown(e) {
  if (e.button !== 0 || !geom) return;
  const [mx] = d3.pointer(e, chart.root.node());
  drag = { mode: e.shiftKey ? "pan" : "brush", x0: mx, x1: mx, domain0: view.domain.slice() };
  e.currentTarget.setPointerCapture(e.pointerId);
}

function onPointerMove(e) {
  if (!geom) return;
  const [mx, my] = d3.pointer(e, chart.root.node());
  const cx = Math.max(0, Math.min(geom.innerW, mx));
  if (drag?.mode === "brush") {
    drag.x1 = cx;
    chart.brush
      .style("display", null)
      .attr("x", Math.min(drag.x0, cx))
      .attr("width", Math.abs(cx - drag.x0))
      .attr("y", 0)
      .attr("height", geom.plotH);
  } else if (drag?.mode === "pan") {
    const [d0, d1] = drag.domain0;
    const shift = ((drag.x0 - mx) / geom.innerW) * (d1 - d0);
    setDomain([d0 + shift, d1 + shift]);
  }
  hoverPx = cx;
  hoverPy = my;
  scheduleHover();
}

function onPointerUp() {
  if (!drag || !geom) return;
  const d = drag;
  drag = null;
  chart.brush.style("display", "none");
  if (d.mode !== "brush") return;
  if (Math.abs(d.x1 - d.x0) > 4) {
    const a = geom.x.invert(Math.min(d.x0, d.x1)).getTime();
    const b = geom.x.invert(Math.max(d.x0, d.x1)).getTime();
    setDomain([a, b]);
  } else if (view.measure.on) {
    placeMeasurePoint();
  } else {
    seekMap(geom.x.invert(d.x0).getTime());
  }
}

// ---- Measure tool --------------------------------------------------------

function setMeasuring(on) {
  view.measure.on = on;
  if (!on) view.measure.a = view.measure.b = null;
  els.measureBtn.classList.toggle("active", on);
  els.measureBtn.setAttribute("aria-pressed", String(on));
  chart.hit.classed("measuring", on);
  scheduleRender();
}

function clearMeasure() {
  view.measure.a = view.measure.b = null;
  scheduleRender();
}

// The point under the pointer: the nearest visible line's sample within
// SNAP_PX, else the raw position in the main plot. Null outside the main plot.
const SNAP_PX = 14;
function measurePointAt(px, py) {
  if (px == null || py == null || !geom) return null;
  const { x, y, mainTop, mainH, visible } = geom;
  if (py < mainTop || py > mainTop + mainH) return null;
  const t = x.invert(px).getTime();
  let best = null;
  let bestD = SNAP_PX;
  for (const s of visible) {
    if (!s.times.length) continue;
    const i = nearestIndex(s.times, t);
    for (const j of [i - 1, i, i + 1]) {
      const v = s.values[j];
      if (j < 0 || j >= s.times.length || !Number.isFinite(v) || (view.logY && v <= 0)) continue;
      const d = Math.hypot(x(s.times[j]) - px, y(v) - py);
      if (d < bestD) {
        bestD = d;
        best = { t: s.times[j], v };
      }
    }
  }
  return best ?? { t, v: y.invert(py) };
}

// First click sets A, second sets B, a third starts over.
function placeMeasurePoint() {
  const p = measurePointAt(hoverPx, hoverPy);
  if (!p) return;
  const m = view.measure;
  if (!m.a || m.b) {
    m.a = p;
    m.b = null;
  } else {
    m.b = p;
  }
  scheduleRender();
}

function fmtDuration(ms) {
  const sign = ms < 0 ? "−" : "";
  let min = Math.round(Math.abs(ms) / 60000);
  const d = Math.floor(min / 1440);
  min -= d * 1440;
  const h = Math.floor(min / 60);
  min -= h * 60;
  const parts = [];
  if (d) parts.push(`${d} d`);
  if (h) parts.push(`${h} h`);
  if (min || !parts.length) parts.push(`${min} min`);
  return sign + parts.join(" ");
}

function fmtDelta(v) {
  return (v > 0 ? "+" : v < 0 ? "−" : "") + fmtValue(Math.abs(v));
}

// A, the cursor (or B) and the triangle's legs: A → (tB, vA) along the
// bottom, then up the side to B, each dashed and labelled once B is set.
function drawMeasure() {
  const { a, b } = view.measure;
  const end = b ?? (a ? measurePointAt(hoverPx, hoverPy) : null);
  if (!a || !geom) {
    chart.measure.style("display", "none");
    return;
  }
  const { x, y } = geom;
  const ax = x(a.t);
  const ay = y(a.v);
  chart.measure.style("display", null);
  const pts = [{ k: "a", cx: ax, cy: ay }];
  if (end) {
    const bx = x(end.t);
    const by = y(end.v);
    pts.push({ k: "b", cx: bx, cy: by });
    chart.measureLegs.style("display", b ? null : "none").attr("d", `M${ax},${ay}H${bx}V${by}`);
    chart.measureHyp.style("display", null).attr("x1", ax).attr("y1", ay).attr("x2", bx).attr("y2", by);
    const { units } = targetVariableInfo();
    const below = by < ay; // the bottom leg's label goes on the side away from B
    chart.measureDt
      .style("display", b ? null : "none")
      .attr("x", (ax + bx) / 2)
      .attr("y", ay + (below ? 15 : -7))
      .text(`Δt ${fmtDuration(end.t - a.t)}`);
    const right = bx >= ax;
    chart.measureDv
      .style("display", b ? null : "none")
      .attr("text-anchor", right ? "start" : "end")
      .attr("x", bx + (right ? 7 : -7))
      .attr("y", (ay + by) / 2 + 4)
      .text(`Δ ${fmtDelta(end.v - a.v)} ${displayUnits(units)}`);
  } else {
    chart.measureLegs.style("display", "none");
    chart.measureHyp.style("display", "none");
    chart.measureDt.style("display", "none");
    chart.measureDv.style("display", "none");
  }
  chart.measurePts
    .selectAll("circle")
    .data(pts, (d) => d.k)
    .join("circle")
    .attr("class", "hydro-measure-pt")
    .attr("r", 4)
    .attr("cx", (d) => d.cx)
    .attr("cy", (d) => d.cy);
}

// Between the first click and the second, the tooltip reads the deltas.
function renderMeasureTooltip() {
  const { a } = view.measure;
  const p = measurePointAt(hoverPx, hoverPy);
  if (!p) return false;
  const { units } = targetVariableInfo();
  const head = document.createElement("div");
  head.className = "hydro-tt-time";
  head.textContent = `From ${fmtTime(new Date(a.t))}`;
  const row = (label, value) => {
    const r = document.createElement("div");
    r.className = "hydro-tt-row";
    const v = document.createElement("span");
    v.className = "hydro-tt-value";
    v.textContent = value;
    const l = document.createElement("span");
    l.className = "hydro-tt-label";
    l.textContent = label;
    r.append(v, l);
    return r;
  };
  els.tooltip.replaceChildren(
    head,
    row(`Δ ${targetVariableInfo().label.toLowerCase()} (${displayUnits(units)})`, fmtDelta(p.v - a.v)),
    row("Δ time", fmtDuration(p.t - a.t)),
  );
  placeTooltip(geom.x(p.t));
  return true;
}

// Move the map's timestep to the one nearest `ms`.
// On a dated timeline the playhead goes there, and every layer with it.
function seekMap(ms) {
  if (axisIsAbsolute() && playheadTime() != null) {
    seekTimeline(ms);
    return;
  }
  if (!state.data || !state.data.timeAbsolute) return;
  const { time, nTimes } = state.data;
  let best = -1;
  let bestDt = Infinity;
  for (let i = 0; i < nTimes; i++) {
    const dt = Math.abs(time[i] - ms);
    if (dt < bestDt) {
      bestDt = dt;
      best = i;
    }
  }
  if (best >= 0) setTimeIndex(best);
}

// ---- Dock resize -------------------------------------------------------

function setupResizeHandle(handle) {
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startH = els.dock.getBoundingClientRect().height;
    const move = (ev) => {
      // The timeline sits below the dock.
      const below = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--tl-h")) || 0;
      const max = window.innerHeight * 0.85 - below;
      const h = Math.max(MIN_DOCK_PX, Math.min(max, startH + startY - ev.clientY));
      document.body.style.setProperty("--hydro-h", `${h}px`);
    };
    // pointercancel fires when capture is lost (a system gesture, a context
    // menu); without it the move/up pair leaked once per interrupted drag.
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
}

// ---- Rendering ---------------------------------------------------------

// The hover readout rebuilds tooltip rows and then measures them, which forces
// a layout flush; at pointer rate that was one flush per move event. One per
// frame is plenty for a crosshair.
let hoverQueued = false;
function scheduleHover() {
  if (hoverQueued) return;
  hoverQueued = true;
  requestAnimationFrame(() => {
    hoverQueued = false;
    drawHover();
  });
}

function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

// Index range of `times` covering [d0, d1], widened by one point either side
// so lines run to the plot edge instead of stopping at the last inner point.
function windowRange(times, d0, d1) {
  const i0 = Math.max(0, d3.bisectLeft(times, d0) - 1);
  const i1 = Math.min(times.length, d3.bisectRight(times, d1) + 1);
  return [i0, i1];
}

function yExtent(list, [d0, d1], log) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of list) {
    const i0 = d3.bisectLeft(s.times, d0);
    const i1 = d3.bisectRight(s.times, d1);
    for (let i = i0; i < i1; i++) {
      const v = s.values[i];
      if (Number.isNaN(v) || (log && v <= 0)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (!Number.isFinite(lo)) return log ? [0.1, 1] : [0, 1];
  if (log) return [lo / 1.2, hi * 1.2];
  const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.1 || 1;
  // Non-negative data keeps a floor at zero rather than padding below it.
  return [lo >= 0 ? Math.max(0, lo - pad) : lo - pad, hi + pad];
}

// Log axes get ticks only at 1/2/5 × 10ⁿ (or just decades when crowded).
function logTicks(y, count) {
  const ticks = y.ticks();
  const mant = (v) => v / 10 ** Math.floor(Math.log10(v) + 1e-9);
  const nice = ticks.filter((v) => [1, 2, 5].some((k) => Math.abs(mant(v) - k) < 1e-6));
  return nice.length > count ? ticks.filter((v) => Math.abs(mant(v) - 1) < 1e-6) : nice;
}

function render() {
  if (!view.target) return;
  const width = els.chart.clientWidth;
  const height = els.chart.clientHeight;
  const visible = view.series.filter((s) => !view.hidden.has(s.key));
  if (!width || !height || !view.full) {
    geom = null;
    chart.svg.style("display", "none");
    return;
  }
  chart.svg.style("display", null).attr("width", width).attr("height", height);

  const plotH = Math.max(40, height - MARGIN.top - MARGIN.bottom);
  const diff = view.diff;
  // The other plots with something visible: above main (the first defined
  // nearest it), then below.
  const extra = view.extra.filter((s) => !view.hidden.has(s.key));
  const stacked = [...plots.values()].filter((p) => p.id !== "main" && extra.some((s) => s.plot === p.id));
  const above = stacked.filter((p) => p.position !== "below").sort((a, b) => b.order - a.order);
  const below = stacked.filter((p) => p.position === "below").sort((a, b) => a.order - b.order);
  // Main hides when only other plots have anything (a catchment's forcings).
  const mainShown = view.series.length > 0 || !stacked.length;
  const placed = [...above, ...below].map((p) => plotSeries(p, extra));
  const innerW = Math.max(
    10,
    width - MARGIN.left - (placed.some((pl) => pl.unitsR) ? MARGIN_RIGHT_AXIS : MARGIN.right),
  );

  // Heights: one plot takes its own share, several at most MAX_STACK_SHARE,
  // and with main hidden they fill the chart.
  const sum = stacked.reduce((t, p) => t + p.height, 0);
  const n = stacked.length;
  const share = n === 1 ? stacked[0].height : Math.min(sum, MAX_STACK_SHARE, 0.18 * n);
  for (const pl of placed) {
    pl.h = mainShown
      ? Math.round((plotH * share * pl.plot.height) / sum)
      : Math.round(((plotH - (n - 1) * PLOT_GAP) * pl.plot.height) / sum);
  }
  let top = 0;
  for (const pl of placed.slice(0, above.length)) {
    pl.top = top;
    top += pl.h + PLOT_GAP;
  }
  const mainTop = top;
  const belowH = placed.slice(above.length).reduce((t, pl) => t + pl.h + PLOT_GAP, 0);
  const mainRegion = mainShown ? plotH - mainTop - belowH : 0;
  const diffH = diff && mainShown ? Math.round((mainRegion - PLOT_GAP) * 0.32) : 0;
  const mainH = diffH ? mainRegion - PLOT_GAP - diffH : mainRegion;
  const diffTop = mainTop + mainH + PLOT_GAP;
  top = mainTop + (mainShown ? mainRegion + PLOT_GAP : 0);
  for (const pl of placed.slice(above.length)) {
    pl.top = top;
    top += pl.h + PLOT_GAP;
  }
  const { units, label } = targetVariableInfo();

  const x = d3.scaleUtc().domain(view.domain).range([0, innerW]);
  const log = view.logY;
  const y = (log ? d3.scaleLog() : d3.scaleLinear())
    .domain(yExtent(visible, view.domain, log))
    .range([mainTop + mainH, mainTop]);
  if (!log) y.nice();
  geom = { x, y, yDiff: null, innerW, plotH, mainTop, mainH, diffTop, diffH, visible, placed };

  chart.main.style("display", mainShown ? null : "none");
  chart.clipMain.attr("y", mainTop).attr("width", innerW).attr("height", mainH);
  chart.hit.attr("width", innerW).attr("height", plotH);

  // Main plot: horizontal gridlines via full-width tick lines.
  const yTickCount = Math.max(2, Math.floor(mainH / 48));
  const yAxis = d3.axisLeft(y).tickSize(-innerW).tickPadding(6).tickFormat(fmtTick);
  if (log) yAxis.tickValues(logTicks(y, yTickCount));
  else yAxis.ticks(yTickCount);
  chart.mainGrid.call(yAxis).call((g) => g.select(".domain").remove());
  chart.mainLabel
    .attr("transform", `translate(${-MARGIN.left + 12},${mainTop + mainH / 2}) rotate(-90)`)
    .text(`${label} (${displayUnits(units)})${log ? " · log" : ""}`);

  const [d0, d1] = view.domain;
  // Models first, observations on top so the reference is never buried.
  const drawOrder = [...visible].sort(
    (a, b) => a.reference - b.reference,
  );
  chart.mainLines
    .selectAll("path")
    .data(drawOrder, (s) => s.key)
    .join("path")
    .attr("class", "hydro-line")
    .attr("stroke", (s) => s.color)
    .attr("stroke-dasharray", (s) => (s.dashed ? "5 3" : null))
    .attr("d", (s) => {
      const [i0, i1] = windowRange(s.times, d0, d1);
      return d3
        .line()
        .defined((i) => !Number.isNaN(s.values[i]) && (!log || s.values[i] > 0))
        .x((i) => x(s.times[i]))
        .y((i) => y(s.values[i]))(indexRange(i0, i1));
    });

  // The other plots, sharing the time axis.
  for (const [id, el] of chart.plotEls) el.g.style("display", placed.some((pl) => pl.plot.id === id) ? null : "none");
  for (const pl of placed) drawPlot(plotEl(pl.plot), pl, x, innerW);

  // Diff strip (A − B), sharing the time axis.
  chart.diff.style("display", diff ? null : "none").attr("transform", `translate(0,${diffTop})`);
  if (diff) {
    const [i0, i1] = windowRange(diff.times, d0, d1);
    const idx = indexRange(i0, i1);
    const [lo, hi] = d3.extent(idx, (i) => diff.values[i]);
    const m = Math.max(Math.abs(lo ?? 0), Math.abs(hi ?? 0)) || 1;
    const yDiff = d3.scaleLinear().domain([-m * 1.08, m * 1.08]).range([diffH, 0]).nice();
    geom.yDiff = yDiff;
    chart.clipDiff.attr("width", innerW).attr("height", diffH);
    chart.diffGrid
      .call(d3.axisLeft(yDiff).ticks(Math.max(2, Math.floor(diffH / 30))).tickSize(-innerW).tickPadding(6).tickFormat(fmtTick))
      .call((g) => g.select(".domain").remove());
    const a = byKey(view.compareA);
    const b = byKey(view.compareB);
    chart.diffLabel
      .attr("transform", `translate(${-MARGIN.left + 12},${diffH / 2}) rotate(-90)`)
      .text("A − B") // replaces any previous <title> child
      .append("title")
      .text(`${a?.label} − ${b?.label}`);
    const area = (clampFn) =>
      d3
        .area()
        .x((i) => x(diff.times[i]))
        .y0(yDiff(0))
        .y1((i) => yDiff(clampFn(diff.values[i], 0)))(idx);
    const diffColors = colormapColors(state.diffColormap, true);
    const at = (t) => diffColors[Math.round(t * (diffColors.length - 1))];
    chart.diffPos.attr("fill", at(0.85)).attr("d", area(Math.max));
    chart.diffNeg.attr("fill", at(0.15)).attr("d", area(Math.min));
    chart.diffZero.attr("x1", 0).attr("x2", innerW).attr("y1", yDiff(0)).attr("y2", yDiff(0));
    chart.diffLine.attr(
      "d",
      d3.line().x((i) => x(diff.times[i])).y((i) => yDiff(diff.values[i]))(idx),
    );
  }

  chart.xAxis
    .attr("transform", `translate(0,${plotH})`)
    .call(
      d3
        .axisBottom(x)
        .ticks(Math.max(2, Math.floor(innerW / 110)))
        .tickFormat(fmtTimeTick)
        .tickSizeOuter(0),
    );

  els.resetBtn.disabled = d0 <= view.full[0] && d1 >= view.full[1];
  drawNowMarker();
  drawHover();
}

// A plot's visible series, split by axis: its own units on the left, one
// other on the right. A third unit is left out, with a warning.
const warnedUnits = new Set();
function plotSeries(plot, extra) {
  const series = extra.filter((s) => s.plot === plot.id);
  const unitsR = series.find((s) => s.units !== plot.units)?.units ?? null;
  const kept = series.filter((s) => {
    if (s.units === plot.units || s.units === unitsR) return true;
    if (!warnedUnits.has(s.key)) console.warn(`Hydrograph plot ${plot.id}: a third unit (${s.units}) for ${s.label}`);
    warnedUnits.add(s.key);
    return false;
  });
  return { plot, series: kept, unitsR, top: 0, h: 0, y: null, yR: null };
}

// An area or bar series fills down to its axis' floor, so the floor is 0.
const filled = (s) => s.kind === "bar" || s.kind === "area";

function plotScale(series, h) {
  const [d0, d1] = view.domain;
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of series) {
    const [i0, i1] = windowRange(s.times, d0, d1);
    for (let i = i0; i < i1; i++) {
      const v = s.values[i];
      if (Number.isNaN(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  const fill = series.some(filled);
  if (fill || !Number.isFinite(lo)) lo = Math.min(0, Number.isFinite(lo) ? lo : 0);
  if (!Number.isFinite(hi) || hi === lo) hi = lo + 1;
  if (!fill) [lo, hi] = [lo - (hi - lo) * 0.08, hi + (hi - lo) * 0.08];
  return d3.scaleLinear().domain([lo, hi]).nice(3).range([h, 0]);
}

// Rates (rain, precipitation) are "bar": a step area, since a value covers its
// whole time step and a long record has too many steps for separate bars.
// "step" is a step line, "area" a filled line, "line" a line.
function drawPlot(el, pl, x, innerW) {
  const { plot, series, unitsR, h, top } = pl;
  const [d0, d1] = view.domain;
  pl.y = plotScale(series.filter((s) => s.units !== unitsR || !unitsR), h);
  pl.yR = unitsR ? plotScale(series.filter((s) => s.units === unitsR), h) : null;
  el.g.attr("transform", `translate(0,${top})`);
  el.clip.attr("width", innerW).attr("height", h);
  const ticks = Math.max(2, Math.floor(h / 28));
  el.grid
    .call(d3.axisLeft(pl.y).ticks(ticks).tickSize(-innerW).tickPadding(6).tickFormat(fmtTick))
    .call((g) => g.select(".domain").remove());
  el.label
    .attr("transform", `translate(${-MARGIN.left + 12},${h / 2}) rotate(-90)`)
    .text(plot.units)
    .append("title")
    .text(plot.label);
  el.gridR.style("display", unitsR ? null : "none");
  el.labelR.style("display", unitsR ? null : "none");
  if (unitsR) {
    el.gridR
      .attr("transform", `translate(${innerW},0)`)
      .call(d3.axisRight(pl.yR).ticks(ticks).tickSize(0).tickPadding(6).tickFormat(fmtTick))
      .call((g) => g.select(".domain").remove());
    el.labelR
      .attr("transform", `translate(${innerW + MARGIN_RIGHT_AXIS - 8},${h / 2}) rotate(90)`)
      .text(unitsR);
  }
  el.body
    .selectAll("path")
    .data(series, (s) => s.key)
    .join("path")
    .attr("class", (s) => (filled(s) ? "hydro-rain-area" : "hydro-line"))
    .attr("fill", (s) => (filled(s) ? s.color : "none"))
    .attr("stroke", (s) => (filled(s) ? "none" : s.color))
    .attr("stroke-dasharray", (s) => (s.dashed ? "5 3" : null))
    .attr("d", (s) => {
      const ys = unitsR && s.units === unitsR ? pl.yR : pl.y;
      const idx = indexRange(...windowRange(s.times, d0, d1));
      const defined = (i) => !Number.isNaN(s.values[i]);
      const curve = s.kind === "bar" || s.kind === "step" ? d3.curveStepAfter : d3.curveLinear;
      const gen = filled(s)
        ? d3.area().y0(h).y1((i) => ys(s.values[i]))
        : d3.line().y((i) => ys(s.values[i]));
      return gen.curve(curve).defined(defined).x((i) => x(s.times[i]))(idx);
    });
}

// The y scale a series on a plot is drawn against.
const seriesScale = (pl, s) => (pl.unitsR && s.units === pl.unitsR ? pl.yR : pl.y);

// The timeline's playhead when it's dated, else the run's timestep.
function drawNowMarker() {
  const t =
    axisIsAbsolute() && playheadTime() != null
      ? playheadTime()
      : state.data?.timeAbsolute
        ? state.data.time[state.timeIndex]
        : undefined;
  const px = t === undefined ? null : geom.x(t);
  const show = px !== null && px >= 0 && px <= geom.innerW;
  chart.mainNow
    .style("display", show && geom.mainH ? null : "none")
    .attr("x1", px).attr("x2", px).attr("y1", geom.mainTop).attr("y2", geom.mainTop + geom.mainH)
    .attr("stroke", CURRENT_TIME_COLOR);
  for (const { plot, h } of geom.placed) {
    plotEl(plot).now
      .style("display", show ? null : "none")
      .attr("x1", px).attr("x2", px).attr("y1", 0).attr("y2", h)
      .attr("stroke", CURRENT_TIME_COLOR);
  }
  chart.diffNow
    .style("display", show && view.diff ? null : "none")
    .attr("x1", px).attr("x2", px).attr("y1", 0).attr("y2", geom.diffH)
    .attr("stroke", CURRENT_TIME_COLOR);
}

// Index of the point in `times` nearest to `t`.
function nearestIndex(times, t) {
  const i = d3.bisectLeft(times, t);
  if (i <= 0) return 0;
  if (i >= times.length) return times.length - 1;
  return t - times[i - 1] <= times[i] - t ? i - 1 : i;
}

// Crosshair snapped to the nearest data time over the visible lines; each
// line reports its own nearest point if it has one within half a step.
// One grow-only index buffer shared by every line/area generator. Zoomed out
// over a full 15-minute observation record, d3.range(i0, i1) was allocating
// ~35k numbers per series per frame on a wheel/drag path.
let indexBuf = [];
function indexRange(i0, i1) {
  const n = Math.max(0, i1 - i0);
  if (indexBuf.length < n) indexBuf = new Array(n);
  else if (indexBuf.length > n) indexBuf.length = n;
  for (let k = 0; k < n; k++) indexBuf[k] = i0 + k;
  return indexBuf;
}

function hideHover() {
  chart.hover.style("display", "none");
  els.tooltip.classList.remove("visible");
}

function drawHover() {
  drawMeasure();
  if (hoverPx == null || !geom || drag?.mode === "pan") return hideHover();
  if (view.measure.a && !view.measure.b) {
    chart.hover.style("display", "none");
    if (renderMeasureTooltip()) return;
    return hideHover();
  }
  const { x, y, visible } = geom;
  const t = x.invert(hoverPx).getTime();
  let snap = null;
  let snapDt = Infinity;
  const candidates = [...visible];
  if (view.diff) candidates.push(view.diff);
  for (const pl of geom.placed) candidates.push(...pl.series);
  for (const s of candidates) {
    if (!s.times.length) continue;
    const i = nearestIndex(s.times, t);
    const dt = Math.abs(s.times[i] - t);
    if (dt < snapDt) {
      snapDt = dt;
      snap = s.times[i];
    }
  }
  if (snap === null) return hideHover();

  const valueAtSnap = (s, step) => {
    const i = nearestIndex(s.times, snap);
    const within = Math.abs(s.times[i] - snap) <= step / 2 + 1;
    return within ? { t: s.times[i], v: s.values[i] } : null;
  };
  const rows = visible.map((s) => ({ s, p: valueAtSnap(s, s.step) }));
  const diffPoint = view.diff ? valueAtSnap(view.diff, medianStep(view.diff.times)) : null;
  const stripPoints = geom.placed.flatMap((pl) => pl.series.map((s) => ({ pl, s, p: valueAtSnap(s, s.step) })));

  const sx = x(snap);
  chart.hover.style("display", null);
  chart.crosshair.attr("x1", sx).attr("x2", sx).attr("y1", 0).attr("y2", geom.plotH);
  const dots = rows
    .filter(({ p }) => p && Number.isFinite(p.v) && (!view.logY || p.v > 0))
    .map(({ s, p }) => ({ key: s.key, color: s.color, cx: x(p.t), cy: y(p.v) }));
  if (diffPoint && Number.isFinite(diffPoint.v) && geom.yDiff) {
    dots.push({
      key: "diff",
      color: DIFF_LINE_COLOR,
      cx: x(diffPoint.t),
      cy: geom.diffTop + geom.yDiff(diffPoint.v),
    });
  }
  for (const { pl, s, p } of stripPoints) {
    if (p && Number.isFinite(p.v) && pl.y) {
      dots.push({ key: s.key, color: s.color, cx: x(p.t), cy: pl.top + seriesScale(pl, s)(p.v) });
    }
  }
  chart.dots
    .selectAll("circle")
    .data(dots, (d) => d.key)
    .join("circle")
    .attr("class", "hydro-dot")
    .attr("r", 4)
    .attr("fill", (d) => d.color)
    .attr("cx", (d) => d.cx)
    .attr("cy", (d) => d.cy);

  renderTooltip(snap, rows, diffPoint, stripPoints, sx);
}

function renderTooltip(snap, rows, diffPoint, stripPoints, sx) {
  const { units } = targetVariableInfo();
  const head = document.createElement("div");
  head.className = "hydro-tt-time";
  head.textContent = fmtTime(new Date(snap));
  const lines = rows.map(({ s, p }) => tooltipRow(s.color, p ? p.v : NaN, s.label, s.dashed));
  if (diffPoint) lines.push(tooltipRow(null, diffPoint.v, "A − B", false, true));
  for (const { s, p } of stripPoints) {
    lines.push(tooltipRow(s.color, p ? p.v : NaN, `${s.label} (${s.units})`, s.dashed));
  }
  const unitsEl = document.createElement("div");
  unitsEl.className = "hydro-tt-units";
  unitsEl.textContent = displayUnits(units);
  els.tooltip.replaceChildren(head, ...lines, unitsEl);
  placeTooltip(sx);
}

// Hang the tooltip right of the crosshair, flipping left near the edge.
function placeTooltip(sx) {
  els.tooltip.classList.add("visible");
  const box = els.chart.getBoundingClientRect();
  const tw = els.tooltip.offsetWidth;
  let left = MARGIN.left + sx + 14;
  if (left + tw > box.width - 4) left = MARGIN.left + sx - 14 - tw;
  els.tooltip.style.left = `${els.chart.offsetLeft + Math.max(4, left)}px`;
  els.tooltip.style.top = `${els.chart.offsetTop + MARGIN.top + 6}px`;
}

function tooltipRow(color, value, label, dashed, isDiff = false) {
  const row = document.createElement("div");
  row.className = "hydro-tt-row";
  const key = document.createElement("span");
  key.className = "hydro-key" + (dashed ? " dashed" : "") + (isDiff ? " diff" : "");
  if (color) key.style.setProperty("--key-color", color);
  const val = document.createElement("span");
  val.className = "hydro-tt-value";
  val.textContent = fmtValue(value);
  const name = document.createElement("span");
  name.className = "hydro-tt-label";
  name.textContent = label;
  row.append(key, val, name);
  return row;
}

// ---- Metrics -----------------------------------------------------------

function scheduleMetrics() {
  clearTimeout(metricsTimer);
  metricsTimer = setTimeout(renderMetrics, METRICS_DEBOUNCE_MS);
}

const METRIC_COLUMNS = [
  ["kge", "KGE", "Kling-Gupta efficiency (1 is perfect)", fmtScore],
  ["nse", "NSE", "Nash-Sutcliffe efficiency (1 is perfect)", fmtScore],
  ["r", "r", "Pearson correlation", fmtScore],
  ["pbias", "PBIAS", "Percent bias: + over-predicts, − under-predicts", (v) => (Number.isFinite(v) ? `${fmtScore(v, 1)}%` : "–")],
  ["rmse", "RMSE", "Root-mean-square error", fmtValue],
  ["n", "n", "Paired points in the visible window", (v) => v.toLocaleString()],
];
// The compare table shows everything the per-run table does, plus MAE. Spelled
// out rather than assembled by index surgery on METRIC_COLUMNS, which broke
// silently if anyone reordered that list.
const COMPARE_METRICS = [
  ["kge", "KGE", "Kling-Gupta efficiency (1 is perfect)", fmtScore],
  ["nse", "NSE", "Nash-Sutcliffe efficiency (1 is perfect)", fmtScore],
  ["r", "r", "Pearson correlation", fmtScore],
  ["pbias", "PBIAS", "Percent bias: + over-predicts, − under-predicts", (v) => (Number.isFinite(v) ? `${fmtScore(v, 1)}%` : "–")],
  ["rmse", "RMSE", "Root-mean-square error", fmtValue],
  ["mae", "MAE", "Mean absolute error", fmtValue],
  ["n", "n", "Paired points in the visible window", (v) => v.toLocaleString()],
];

function renderMetrics() {
  if (!view.target || !view.domain) return;
  const [d0, d1] = view.domain;
  els.window.textContent = `${fmtShortTime(new Date(d0))} → ${fmtShortTime(new Date(d1))} UTC`;

  const obs = view.series.find((s) => s.reference) ?? null;
  els.obsSection.style.display = obs ? "" : "none";
  if (obs) {
    const rows = view.series
      .filter((s) => !s.reference)
      .map((s) => {
        const p = alignSeries(s, obs, d0, d1);
        return { s, m: computeMetrics(p.sim, p.ref) };
      });
    els.obsTable.replaceChildren(metricsHead(), ...rows.map(metricsRow));
  }

  const a = byKey(view.compareA);
  const b = byKey(view.compareB);
  if (a && b && a !== b) {
    const p = alignSeries(a, b, d0, d1);
    const m = computeMetrics(p.sim, p.ref);
    els.compareTable.replaceChildren(
      ...COMPARE_METRICS.map(([k, name, desc, fmt]) => {
        const tr = document.createElement("tr");
        const th = document.createElement("th");
        th.textContent = name;
        th.title = desc;
        const td = document.createElement("td");
        td.textContent = m ? fmt(m[k]) : "–";
        tr.append(th, td);
        return tr;
      }),
    );
  } else {
    els.compareTable.replaceChildren();
  }
}

function metricsHead() {
  const tr = document.createElement("tr");
  const first = document.createElement("th");
  first.textContent = "Run";
  tr.append(first);
  for (const [, name, desc] of METRIC_COLUMNS) {
    const th = document.createElement("th");
    th.textContent = name;
    th.title = desc;
    tr.append(th);
  }
  return tr;
}

function metricsRow({ s, m }) {
  const tr = document.createElement("tr");
  if (view.hidden.has(s.key)) tr.className = "off";
  const name = document.createElement("td");
  name.className = "hydro-metric-name";
  const key = document.createElement("span");
  key.className = "hydro-key" + (s.dashed ? " dashed" : "");
  key.style.setProperty("--key-color", s.color);
  const label = document.createElement("span");
  label.textContent = s.label;
  name.title = s.label;
  name.append(key, label);
  tr.append(name);
  for (const [k, , , fmt] of METRIC_COLUMNS) {
    const td = document.createElement("td");
    td.textContent = m ? fmt(m[k]) : "–";
    tr.append(td);
  }
  return tr;
}
