// ====================================================================
// The TWI plugin: the topographic wetness index from the map's DEM tiles,
// shown three ways (twiState.display):
//
// - "catchment": one value (mean or median) per catchment, computed at a
//   fixed resolution for the catchments in view and kept (compute.js,
//   cache.js), painted on the catchments in N bins (paint.js).
// - "zones": each cell binned within its own catchment (N zones per
//   catchment, driest to wettest), and
// - "cell": each cell's value in N bins, both from a field over the view
//   that follows the map's zoom like the flow particles' (field.js,
//   fieldpaint.js).
//
// Its entry, "Wetness index (TWI)", starts and stops the computing; the
// panel holds the display, the bins (count, method, range), the colours and
// each display's own settings, all in the `twi` setting. Opacity is a style
// target.
// ====================================================================
import { fillColormapSelect } from "../../ui/colormap.js";
import { isColormap } from "../../color/colormaps.js";
import { onTerrainChange } from "../../dem/terrain.js";
import { DIVIDE_FEATURE } from "../../config.js";
import { twiState } from "./state.js";
import { TWI_RESOLUTIONS, TWI_DEFAULT_RES, TWI_MIN_BINS, TWI_MAX_BINS, TWI_FIXED_RANGE, TWI_LAYER } from "./constants.js";
import {
  setTwiTask,
  onTwiStatus,
  onTwiChange,
  scheduleTwiPlan,
  startTwi,
  stopTwi,
  setTwiResolution,
  clearTwi,
  terrainChanged,
  cellMetres,
} from "./compute.js";
import {
  setupTwiPaint,
  teardownTwiPaint,
  applyTwiPaint,
  setTwiOpacity,
  setTwiLayerVisible,
  repaintAll,
  twiTileLoaded,
  removeTwiState,
  twiStyleLoaded,
  binCounts,
  sortedValues,
} from "./paint.js";
import {
  onTwiField,
  onTwiFieldStatus,
  refreshTwiField,
  scheduleTwiField,
  stopTwiField,
  twiFieldTileLoaded,
  twiFieldZoom,
} from "./field.js";
import {
  setupTwiFieldPaint,
  drawTwiField,
  twiFieldAt,
  twiFieldBin,
  fieldBinShares,
  setTwiFieldOpacity,
  setTwiFieldVisible,
  twiFieldStyleLoaded,
} from "./fieldpaint.js";
import { binColors } from "./bins.js";
import { demSource } from "../../dem/source.js";

const DISPLAYS = { catchment: "Per catchment", zones: "Zones within each catchment", cell: "Per cell" };
const STATS = { mean: "Mean", p50: "Median" };
const METHODS = { quantile: "Quantile", equal: "Equal interval", fixed: "Fixed range" };
const DETAILS = new Set([-2, -1, 0]);
const REBIN_MS = 500;
const TERRAIN_MS = 1500;

let ctx = null;
let entry = null;
let setting = null;
const $ = (id) => document.getElementById(id);
const isField = () => twiState.display !== "catchment";

// ---- The `twi` setting -------------------------------------------------------
// display/res/stat/method/bins/colormap/reverse/detail/outline[/min/max]

const RES_ZOOMS = new Set(TWI_RESOLUTIONS.map((r) => r.z));

function encode(v) {
  const parts = [v.display, v.res, v.stat, v.method, v.bins, v.colormap, v.reverse ? 1 : 0, v.detail, v.outline ? 1 : 0];
  // The range is kept while another method is chosen, so it's saved then too.
  if (v.method === "fixed" || v.min !== TWI_FIXED_RANGE[0] || v.max !== TWI_FIXED_RANGE[1]) parts.push(v.min, v.max);
  return parts.join("/");
}

function decode(s) {
  const [display, res, stat, method, bins, colormap, reverse, detail, outline, min, max] = String(s).split("/");
  const v = {
    display,
    res: Number(res),
    stat,
    method,
    bins: Number(bins),
    colormap,
    reverse: reverse !== "0",
    detail: Number(detail),
    outline: outline !== "0",
    min: min === undefined ? TWI_FIXED_RANGE[0] : Number(min),
    max: max === undefined ? TWI_FIXED_RANGE[1] : Number(max),
  };
  if (!(display in DISPLAYS) || !RES_ZOOMS.has(v.res) || !(stat in STATS) || !(method in METHODS)) return undefined;
  if (!Number.isInteger(v.bins) || v.bins < TWI_MIN_BINS || v.bins > TWI_MAX_BINS) return undefined;
  if (!isColormap(colormap) || !DETAILS.has(v.detail)) return undefined;
  if (!Number.isFinite(v.min) || !Number.isFinite(v.max)) return undefined;
  return v;
}

const KEYS = ["display", "res", "stat", "method", "bins", "colormap", "reverse", "detail", "outline", "min", "max"];
const current = () => Object.fromEntries(KEYS.map((k) => [k, twiState[k]]));
const save = () => setting.set(current());

// ---- Panel -----------------------------------------------------------------

const fmt = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "–");
const pct = (x) => `${Math.round(x * 100)}%`;

// One legend row: swatch, label, note.
function binRow(color, text, note) {
  const row = document.createElement("div");
  row.className = "twi-bin";
  const sw = document.createElement("span");
  sw.className = "twi-swatch";
  sw.style.background = color;
  const range = document.createElement("span");
  range.className = "twi-range";
  range.textContent = text;
  const count = document.createElement("span");
  count.className = "twi-count";
  count.textContent = note;
  row.append(sw, range, count);
  return row;
}

const rangeText = (breaks, i) => {
  const lo = i === 0 ? null : breaks[i - 1];
  const hi = i === breaks.length ? null : breaks[i];
  return lo === null ? `< ${fmt(hi)}` : hi === null ? `≥ ${fmt(lo)}` : `${fmt(lo)} – ${fmt(hi)}`;
};

function renderLegend() {
  if (!ctx.root.isConnected) return;
  const box = $("twiLegend");
  const n = twiState.bins;
  const colors = binColors(n, twiState.colormap, twiState.reverse);
  box.replaceChildren();
  const empty = (text) => {
    const p = document.createElement("p");
    p.className = "info-text";
    p.textContent = text;
    box.append(p);
  };
  const { display, method } = twiState;
  if (display === "catchment") {
    const breaks = twiState.breaks;
    if (!twiState.entries.size) return empty("No catchments computed yet.");
    const counts = binCounts(breaks);
    colors.forEach((c, i) => box.append(binRow(c, rangeText(breaks, i), counts[i].toLocaleString())));
    return;
  }
  const f = twiState.field;
  if (!f) return empty("Nothing computed for this view yet.");
  // A zones field with no catchments in it is drawn in per-cell bins.
  const zones = display === "zones" && f.zones && f.label;
  if (zones && method !== "fixed") {
    colors.forEach((c, i) => {
      const text =
        method === "quantile"
          ? `${pct(i / n)} – ${pct((i + 1) / n)} of its cells`
          : `step ${i + 1} of its 1–99% range`;
      box.append(binRow(c, text, i === 0 ? "driest" : i === n - 1 ? "wettest" : ""));
    });
    return;
  }
  const breaks = twiState.fieldBreaks;
  const shares = zones ? [] : fieldBinShares();
  colors.forEach((c, i) => box.append(binRow(c, rangeText(breaks, i), shares.length ? pct(shares[i]) : "")));
}

// Show each control only in the displays it applies to.
function syncControls() {
  const d = twiState.display;
  for (const el of ctx.root.querySelectorAll("[data-twi-show]")) {
    el.style.display = el.dataset.twiShow.split(" ").includes(d) ? "" : "none";
  }
  $("twiFixed").style.display = twiState.method === "fixed" ? "" : "none";
  syncResNote();
}

function syncResNote() {
  const dem = demSource();
  const lat = ctx.map.getCenter().lat;
  const m = isField() ? (dem ? cellMetres(lat, dem, twiFieldZoom(dem)) : NaN) : cellMetres(lat);
  $("twiResNote").textContent = Number.isFinite(m)
    ? `${m.toFixed(1)} m cells here${isField() ? " (at most; stepped down to fit)" : ""}`
    : "";
}

// Recolour everything for the bins, method or colours.
function rebinNow() {
  clearTimeout(rebinTimer);
  rebinTimer = null;
  applyTwiPaint();
  if (twiState.field) drawTwiField();
  renderLegend();
}
let rebinTimer = null;
function rebinSoon() {
  clearTimeout(rebinTimer);
  rebinTimer = setTimeout(rebinNow, REBIN_MS);
}

// ---- Displays ------------------------------------------------------------

function startDisplay() {
  if (isField()) {
    setTwiLayerVisible(false);
    refreshTwiField(true);
  } else {
    applyTwiPaint();
    setTwiLayerVisible(true);
    startTwi();
  }
  renderLegend();
}

function stopDisplay(display) {
  if (display === "catchment") {
    stopTwi();
    setTwiLayerVisible(false);
  } else {
    stopTwiField();
    setTwiFieldVisible(false);
  }
}

function setDisplay(d) {
  const old = twiState.display;
  if (d === old) return;
  twiState.display = d;
  syncControls();
  if (!twiState.active) return renderLegend();
  if (old === "zones" && d === "cell" && twiState.field) {
    // Same cells, no catchments needed: just recolour.
    twiState.field.zones = false;
    rebinNow();
    return;
  }
  stopDisplay(old);
  startDisplay();
}

// ---- Hover -----------------------------------------------------------------

function catchmentRows(point) {
  if (!ctx.map.getLayer(TWI_LAYER)) return null;
  const f = ctx.map.queryRenderedFeatures(point, { layers: [TWI_LAYER] })[0];
  if (!f || f.id == null) return null;
  const e = twiState.entries.get(f.id);
  if (!e) return null;
  const res = TWI_RESOLUTIONS.find((r) => r.z === twiState.res)?.label ?? "";
  return {
    title: `Wetness index · cat-${f.id}`,
    rows: [
      ["Mean", `${fmt(e.mean)} ± ${fmt(e.std)}`],
      ["Median", `${fmt(e.p50)} (10–90%: ${fmt(e.p10, 1)}–${fmt(e.p90, 1)})`],
      ["Cells", `${e.cells.toLocaleString()} at ${res}${e.edited ? " · edited terrain" : ""}${e.partial ? " · tiles missing" : ""}`],
    ],
    outline: { divide: f.id },
  };
}

function fieldRows(lngLat) {
  const hit = twiFieldAt(lngLat);
  if (!hit) return null;
  const bin = twiFieldBin(hit);
  const f = twiState.field;
  const zones = twiState.display === "zones" && f?.zones && f.label;
  // Zones draw nothing outside the catchments.
  if (zones && hit.id == null) return null;
  const rows = [["TWI", fmt(hit.v)]];
  if (zones) {
    rows.push(["Zone", bin == null ? "–" : `${bin + 1} of ${twiState.bins}`]);
    rows.push(["In its catchment", `wetter than ${pct(hit.pct)} of cat-${hit.id}`]);
  } else if (bin != null) {
    rows.push(["Bin", `${bin + 1} of ${twiState.bins}`]);
  }
  return {
    title: "Wetness index · cell",
    rows,
    ...(zones ? { outline: { divide: hit.id } } : {}),
  };
}

// ---- Setup -----------------------------------------------------------------

export default function setup(c) {
  ctx = c;
  setTwiTask(ctx.url("worker/twitask.js"));

  setting = ctx.setting({
    key: "twi",
    label: "Wetness index",
    default: { ...current(), res: TWI_DEFAULT_RES, min: TWI_FIXED_RANGE[0], max: TWI_FIXED_RANGE[1] },
    encode,
    decode,
    summary: (v) =>
      [
        DISPLAYS[v.display],
        v.display === "catchment" && `${TWI_RESOLUTIONS.find((r) => r.z === v.res)?.label} · ${STATS[v.stat]}`,
        `${v.bins} bins, ${METHODS[v.method].toLowerCase()}`,
      ]
        .filter(Boolean)
        .join(" · "),
  });
  Object.assign(twiState, setting.value);

  // Display.
  const displaySelect = $("twiDisplay");
  displaySelect.value = twiState.display;
  ctx.on(displaySelect, "change", () => {
    setDisplay(displaySelect.value);
    save();
  });

  // Per catchment: resolution and value.
  const resSelect = $("twiRes");
  resSelect.replaceChildren(...TWI_RESOLUTIONS.map((r) => new Option(r.label, String(r.z))));
  resSelect.value = String(twiState.res);
  ctx.on(resSelect, "change", () => {
    setTwiResolution(Number(resSelect.value));
    syncResNote();
    save();
  });
  const statSelect = $("twiStat");
  statSelect.value = twiState.stat;
  ctx.on(statSelect, "change", () => {
    twiState.stat = statSelect.value;
    rebinNow();
    repaintAll();
    save();
  });
  ctx.on($("twiClearBtn"), "click", () => {
    if (confirm("Forget every computed per-catchment wetness index, saved ones included?")) clearTwi();
  });

  // The field: detail, and the zones' outlines.
  const detailSelect = $("twiDetail");
  detailSelect.value = String(twiState.detail);
  ctx.on(detailSelect, "change", () => {
    twiState.detail = Number(detailSelect.value);
    syncResNote();
    refreshTwiField(true);
    save();
  });
  const outline = $("twiOutline");
  outline.checked = twiState.outline;
  ctx.on(outline, "change", () => {
    twiState.outline = outline.checked;
    if (twiState.field) drawTwiField();
    save();
  });

  // Bins and colours.
  const methodSelect = $("twiMethod");
  methodSelect.value = twiState.method;
  ctx.on(methodSelect, "change", () => {
    twiState.method = methodSelect.value;
    syncControls();
    rebinNow();
    save();
  });
  for (const [id, key] of [["twiMin", "min"], ["twiMax", "max"]]) {
    const input = $(id);
    input.value = twiState[key];
    ctx.on(input, "change", () => {
      const raw = input.value.trim();
      const v = Number(raw);
      if (raw === "" || !Number.isFinite(v)) {
        input.value = twiState[key];
        return;
      }
      twiState[key] = v;
      rebinNow();
      save();
    });
  }
  const bins = $("twiBins");
  bins.min = TWI_MIN_BINS;
  bins.max = TWI_MAX_BINS;
  ctx.slider(twiState, "twiBins", "bins", (v) => `${v}`, () => {
    rebinNow();
    save();
  });
  fillColormapSelect($("twiColormap"), false, twiState.colormap);
  ctx.on($("twiColormap"), "change", () => {
    twiState.colormap = $("twiColormap").value;
    rebinNow();
    save();
  });
  const reverse = $("twiReverse");
  reverse.checked = twiState.reverse;
  ctx.on(reverse, "change", () => {
    twiState.reverse = reverse.checked;
    rebinNow();
    save();
  });
  syncControls();
  ctx.onMap("moveend", syncResNote);

  // Status and results.
  const showStatus = ({ kind, text }) => ctx.root.isConnected && ctx.status(kind, text);
  ctx.onOff(onTwiStatus(showStatus));
  ctx.onOff(onTwiFieldStatus(showStatus));
  ctx.onOff(
    onTwiChange(({ removed }) => {
      if (removed?.length) removeTwiState(removed);
      repaintAll();
      rebinSoon();
      ctx.hover.refresh();
    }),
  );
  ctx.onOff(
    onTwiField(() => {
      drawTwiField();
      renderLegend();
      ctx.hover.refresh();
    }),
  );

  setupTwiPaint(ctx);
  setupTwiFieldPaint(ctx);
  renderLegend();

  ctx.style.target({
    key: "catchments",
    label: "Wetness index",
    props: { opacity: { type: "range", label: "Opacity", def: 0.75, min: 0.05, max: 1, step: 0.05 } },
    apply(v) {
      twiState.opacity = v.opacity;
      setTwiOpacity();
      setTwiFieldOpacity(v.opacity);
    },
  });

  // The map: a move changes what's on screen (to paint, to compute); a
  // divides tile landing may complete outlines; a style switch drops the
  // feature-state and the canvas texture.
  ctx.onMap("settled", () => {
    if (!twiState.active || isField()) return;
    repaintAll();
    scheduleTwiPlan();
  });
  ctx.onMap("moveend", () => {
    if (twiState.active && isField()) scheduleTwiField();
  });
  ctx.onMap("sourcedata", (e) => {
    if (e.sourceId !== DIVIDE_FEATURE.source || !e.tile || !twiState.active) return;
    if (isField()) {
      twiFieldTileLoaded();
      return;
    }
    twiTileLoaded(e.tile.tileID);
    scheduleTwiPlan();
  });
  ctx.onMap("style.load", () => {
    twiStyleLoaded();
    twiFieldStyleLoaded();
  });

  // Terrain edits: what's under them is recomputed, once the edits pause.
  let terrainTimer = null;
  ctx.onOff(
    onTerrainChange(() => {
      clearTimeout(terrainTimer);
      terrainTimer = setTimeout(() => {
        terrainChanged();
        if (twiState.active && isField()) refreshTwiField(true);
      }, TERRAIN_MS);
    }),
  );

  entry = ctx.layers.entry({
    id: "catchments",
    label: "Wetness index (TWI)",
    withPanel: true,
    style: "catchments",
    show: () => {
      twiState.active = true;
      startDisplay();
    },
    hide: () => {
      twiState.active = false;
      stopDisplay(twiState.display);
      ctx.status("idle", "Show the layer to start");
    },
  });

  ctx.legends.add({
    id: "twi",
    stepped: true,
    get title() {
      return twiState.display === "catchment"
        ? `Wetness index (${STATS[twiState.stat].toLowerCase()} per catchment)`
        : twiState.display === "zones"
          ? "Wetness index zones (within each catchment)"
          : "Wetness index (per cell)";
    },
    get min() {
      return legendEnd(0);
    },
    get max() {
      return legendEnd(1);
    },
    get colors() {
      return binColors(twiState.bins, twiState.colormap, twiState.reverse);
    },
    visible: () => entry.visible && (isField() ? !!twiState.field : twiState.entries.size > 0),
  });

  ctx.hover.section({
    order: 40,
    enabled: () => entry.visible,
    rows: (point, lngLat) => (isField() ? fieldRows(lngLat) : catchmentRows(point)),
  });

  ctx.onOff(() => {
    clearTimeout(rebinTimer);
    clearTimeout(terrainTimer);
    twiState.active = false;
    stopTwi();
    stopTwiField();
    teardownTwiPaint();
  });
}

// The legend's ends: the range the bins span (end 0 = low, 1 = high).
function legendEnd(end) {
  const { display, method } = twiState;
  if (display === "zones" && method !== "fixed") return end ? "Wettest" : "Driest";
  if (method === "fixed") return fmt(end ? Math.max(twiState.min, twiState.max) : Math.min(twiState.min, twiState.max), 1);
  const s = display === "catchment" ? sortedValues() : twiState.field?.sample;
  if (!s?.length) return "–";
  return fmt(end ? s[s.length - 1] : s[0], 1);
}
