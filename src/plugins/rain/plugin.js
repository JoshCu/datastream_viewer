// ====================================================================
// The rain plugin: pick a product, variable and dates, and load the view;
// the timeline steps through it. The reads are data.js (+ worker/rain.js),
// the map side map.js, the hydrograph provider hydro.js; this owns the
// panel. Nothing touches the network until a Load button.
//
// The `rain` setting is the product, variable and dates
// ("mrms/precipitation_surface/2024-05-01/2024-05-07"; no dates = the
// product's usual window up to today), so a link carries the load's choice.
// ====================================================================
import { map } from "../../state.js";
import { TIMELINE_COLORS } from "../../config.js";
import { colormapColors, colormapGradient } from "../../color/colormaps.js";
import { fillColormapSelect } from "../../ui/colormap.js";
import { RAIN_CATCHMENT_LAYER, RAIN_CONFIRM_BYTES, RAIN_PRODUCTS } from "./constants.js";
import { rainState } from "./state.js";
import { loadRainGrid, planRainLoad, setRainWorker } from "./data.js";
import { renderRainCredit } from "./credit.js";
import {
  clearRain,
  invalidateRainView,
  onRainChange,
  rainCatchmentValue,
  rainCellAt,
  rainDivideTileLoaded,
  rainValueAt,
  restoreRainAfterStyle,
  setRainColormap,
  setRainCreditSink,
  setRainDisplay,
  setRainTimeIndex,
  setRainVisible,
  showRainGrid,
} from "./map.js";
import { setupRainHydro } from "./hydro.js";

let ctx;
const $ = (id) => ctx.$(id);
const status = (kind, text) => ctx.status(kind, text);
const DAY_MS = 24 * 3600 * 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

let busy = false;
let choice; // the `rain` setting

const fmtBytes = (b) =>
  b < 1024 * 1024
    ? `${(b / 1024).toFixed(0)} kB`
    : b < 1024 ** 3
      ? `${(b / 1024 ** 2).toFixed(1)} MB`
      : `${(b / 1024 ** 3).toFixed(2)} GB`;

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (input) => (input.value ? Date.parse(`${input.value}T00:00:00Z`) : NaN);
const fmtTime = (ms) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")}Z`;

// "product/variable[/from/to]" -> its parts, or undefined if it doesn't parse.
function parseChoice(raw) {
  const [product, variable, from, to] = String(raw).split("/");
  if (!RAIN_PRODUCTS[product]?.variables[variable]) return undefined;
  if (from !== undefined && !(DAY_RE.test(from) && DAY_RE.test(to ?? ""))) return undefined;
  return { product, variable, from, to };
}

// The panel's current pick, as the setting's value; dates only if the user
// set their own.
function saveChoice(ownDates) {
  const parts = [rainState.product, rainState.variable];
  if (ownDates) parts.push($("rainFrom").value, $("rainTo").value);
  choice.set(parts.join("/"));
}

function syncVariables() {
  const { variables } = RAIN_PRODUCTS[rainState.product];
  $("rainVariable").replaceChildren(
    ...Object.entries(variables).map(([key, v]) => new Option(`${v.label} (${v.units})`, key)),
  );
  if (!variables[rainState.variable]) rainState.variable = Object.keys(variables)[0];
  $("rainVariable").value = rainState.variable;
}

function setDefaultDates() {
  const { defaultDays } = RAIN_PRODUCTS[rainState.product];
  const today = Date.now();
  $("rainTo").value = isoDay(today);
  $("rainFrom").value = isoDay(today - defaultDays * DAY_MS);
}

function viewBounds() {
  const b = map.getBounds();
  return {
    west: Math.max(-180, b.getWest()),
    south: Math.max(-90, b.getSouth()),
    east: Math.min(180, b.getEast()),
    north: Math.min(90, b.getNorth()),
  };
}

async function load() {
  if (busy) return;
  const fromMs = dayMs($("rainFrom"));
  const toMs = dayMs($("rainTo"));
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs < fromMs) {
    status("error", "Pick a date range");
    return;
  }
  busy = true;
  $("rainLoadBtn").disabled = true;
  try {
    status("loading", "Measuring the download…");
    const plan = await planRainLoad({
      product: rainState.product,
      variable: rainState.variable,
      fromMs,
      toMs: toMs + DAY_MS - 1,
      bounds: viewBounds(),
    });
    const sampling = plan.stride > 1 ? `, every ${plan.stride}th cell` : "";
    const summary =
      `${plan.chunks.length} chunks, ${fmtBytes(plan.bytes)} to download, ` +
      `${fmtBytes(plan.memoryBytes)} in memory (${plan.nT} steps × ${plan.ny} × ${plan.nx}${sampling})`;
    if (plan.bytes > RAIN_CONFIRM_BYTES && !confirm(`This load means ${summary}. Continue?`)) {
      status("idle", "Load cancelled");
      return;
    }
    status("loading", `Loading ${summary}…`);
    const grid = await loadRainGrid(plan, {
      onProgress: (done, total, bytes) =>
        status("loading", `Loading chunks ${done} / ${total} · ${fmtBytes(bytes)}`),
    });
    showRainGrid(grid);
    status("success", `${grid.nT} steps × ${grid.ny} × ${grid.nx}${sampling} · ${fmtBytes(grid.bytes)}`);
  } catch (err) {
    console.error("Rainfall load error:", err);
    status("error", `Error: ${err.message}`);
  } finally {
    busy = false;
    $("rainLoadBtn").disabled = false;
  }
}

function syncLegend() {
  const grid = rainState.grid;
  if (!grid) return;
  const { label, units, min, max, log } = grid.info;
  $("rainLegendTitle").textContent = `${RAIN_PRODUCTS[grid.product].name} ${label} (${units})${log ? " · log" : ""}`;
  $("rainLegendGradient").style.background = colormapGradient(colormapColors(rainState.colormap));
  $("rainLegendMin").textContent = String(min);
  $("rainLegendMax").textContent = String(max);
}

// ---- Setup ------------------------------------------------------------------

// The hover tooltip's section: the cell under the cursor (outlined), or the
// catchment's mean when drawn by catchment.
function hoverRows(point, lngLat) {
  const grid = rainState.grid;
  const { label, units } = grid.info;
  const name = RAIN_PRODUCTS[grid.product].name;
  const time = ["Time", fmtTime(grid.time[rainState.timeIndex])];
  if (rainState.display === "catchments") {
    const id = map.queryRenderedFeatures(point, { layers: [RAIN_CATCHMENT_LAYER] })[0]?.id;
    if (id == null) return null;
    const mean = rainCatchmentValue(id);
    const text = mean === undefined || mean < 0 ? "no data" : `${mean.toFixed(2)} ${units}`;
    return { title: `${name} · cat-${id}`, rows: [[`${label} (mean)`, text], time], outline: { divide: id } };
  }
  const cell = rainCellAt(lngLat.lng, lngLat.lat);
  if (!cell) return null;
  const text = Number.isNaN(cell.value) ? "no data" : `${cell.value.toFixed(2)} ${units}`;
  return {
    title: `${name} cell`,
    rows: [[label, text], ["Centre", `${cell.lat.toFixed(3)}, ${cell.lng.toFixed(3)}`], time],
    outline: { key: cell.key, ring: cell.ring },
  };
}

export default function setup(c) {
  ctx = c;
  setRainWorker((task, msg) => ctx.worker.run(task, msg));
  setRainCreditSink((credit) => ctx.credit(credit));

  choice = ctx.setting({
    key: "rain",
    label: "Rainfall",
    default: "mrms/precipitation_surface",
    decode: (raw) => (parseChoice(raw) ? raw : undefined),
    summary: (v) => {
      const { product, variable, from, to } = parseChoice(v);
      const p = RAIN_PRODUCTS[product];
      return [p.name, p.variables[variable].label, from && `${from} – ${to}`].filter(Boolean).join(" · ");
    },
  });
  const picked = parseChoice(choice.value);
  rainState.product = picked.product;
  rainState.variable = picked.variable;

  $("rainProduct").replaceChildren(
    ...Object.entries(RAIN_PRODUCTS).map(([key, p]) => new Option(p.label, key)),
  );
  $("rainProduct").value = rainState.product;
  syncVariables();
  if (picked.from) {
    $("rainFrom").value = picked.from;
    $("rainTo").value = picked.to;
  } else setDefaultDates();
  renderRainCredit($("rainCredit"), rainState.product);
  fillColormapSelect($("rainColormap"), false, rainState.colormap);

  $("rainProduct").addEventListener("change", (e) => {
    rainState.product = e.target.value;
    syncVariables();
    setDefaultDates();
    renderRainCredit($("rainCredit"), rainState.product);
    saveChoice(false);
  });
  $("rainVariable").addEventListener("change", (e) => {
    rainState.variable = e.target.value;
    saveChoice(!!parseChoice(choice.value)?.from);
  });
  for (const id of ["rainFrom", "rainTo"]) $(id).addEventListener("change", () => saveChoice(true));
  $("rainLoadBtn").addEventListener("click", load);
  $("rainClearBtn").addEventListener("click", () => {
    clearRain();
    status("idle", "Idle");
  });
  $("rainDisplay").addEventListener("change", (e) => setRainDisplay(e.target.value));
  $("rainColormap").addEventListener("change", (e) => {
    setRainColormap(e.target.value);
    syncLegend();
  });

  ctx.time.tracks(() => {
    const grid = rainState.grid;
    if (!grid) return [];
    const product = RAIN_PRODUCTS[grid.product];
    return [
      {
        key: "rain",
        label: grid.product.toUpperCase(),
        detail: `${product.name} ${grid.info.label}`,
        color: TIMELINE_COLORS.rain,
        times: grid.time,
        index: () => rainState.timeIndex,
        seek: setRainTimeIndex,
        visible: () => rainState.visible,
        setVisible: setRainVisible,
      },
    ];
  });

  onRainChange(({ kind }) => {
    if (kind === "time") {
      ctx.time.moved("rain", rainState.timeIndex);
      return;
    }
    ctx.time.sync();
    const grid = rainState.grid;
    $("rainControls").style.display = grid ? "" : "none";
    $("rainClearBtn").disabled = !grid;
    if (!grid) return;
    syncLegend();
    // The credit on show is the loaded product's until the picker moves on.
    renderRainCredit($("rainCredit"), grid.product);
  });

  ctx.hover.section({ order: 20, enabled: () => !!rainState.grid && rainState.visible, rows: hoverRows });
  onRainChange(() => ctx.hover.refresh());

  // The map side's hooks: a basemap switch drops its runtime source and
  // layers, the camera settling changes the catchments in view, and a
  // divides tile may complete catchments.
  ctx.onMap("style.load", restoreRainAfterStyle);
  ctx.onMap("moveend", invalidateRainView);
  ctx.onMap("sourcedata", (e) => {
    if (e.sourceId === "divides" && e.tile) rainDivideTileLoaded();
  });
  ctx.onOff(clearRain);
  setupRainHydro(ctx);

  ctx.onMap("mousemove", (e) => {
    const grid = rainState.grid;
    if (!grid) return;
    const v = rainValueAt(e.lngLat.lng, e.lngLat.lat);
    $("rainHover").textContent =
      v === undefined
        ? "Off the loaded area"
        : Number.isNaN(v)
          ? "No data here"
          : `${v.toFixed(2)} ${grid.info.units} at ${e.lngLat.lat.toFixed(2)}, ${e.lngLat.lng.toFixed(2)}`;
  });
}
