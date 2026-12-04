// ====================================================================
// The variable control (docs/plugins.md, "Variable control"): the variable
// buttons, colour scale, colour range, colour map, flow units, legend and
// statistics that the Run panel, and any plugin through
// ctx.ui.variableControl, embed. A component, instantiated once per owner:
// it renders controls and says what changed; the owner paints.
//
//   const vc = variableControl({
//     mount,                     // element to render into
//     dataset: () => run,        // dataset-shaped (matrices, bounds, nTimes) or null
//     colorDataset: () => ds,    // what the legend and the distribution stats
//                                // are built from (the run's view stand-in);
//                                // default: dataset()
//     variables: () => [{ key, label, units, scale?, offset?, disabled? }],
//     show: { variable, scale, range, colormap, units, legend, stats },
//     value: { variable, scale, colormap, diffColormap, range },  // initial
//     legend: () => ({ title, min, max, colors }),   // legend-only owners
//     setting: "run",            // optional: a settings component (URL + saved)
//     settingLabel: "Run display",
//     idPrefix: "run",           // ids for the selects' labels
//     onChange(value, what) {},  // what: "variable" | "scale" | "range" | "colormap"
//   });
//   vc.value      { variable, scale, colormap, range }; colormap is the
//                 diff one for a diff (isDiff) dataset
//   vc.refresh()  the dataset, its bounds or the view changed
//   vc.setTime(i) the "now" statistics follow step i
//   vc.legend()   { title, min, max, colors } as shown, for ui/legends.js
//   vc.destroy()  drop its listeners (the host calls it for plugins)
//
// Units: a variable in m³/s goes through units.js (the flow units picker);
// others may carry `scale` / `offset` from file to display units, as
// forcingMeta does. A diff gets the diverging colour maps first, its own
// colour-map choice (not saved or linked: a diff can't be in a link) and a
// "diff" legend title.
// ====================================================================
import { SCALE_LABELS } from "../config.js";
import { colormapColors, colormapGradient, isColormap } from "../color/colormaps.js";
import { quantileOf, resultSamples } from "../color/breaks.js";
import { stepTotals } from "../data/access.js";
import { displayUnits, flowUnits, onFlowUnitsChange, setFlowUnits, toDisplay } from "../units.js";
import { fillColormapSelect } from "./colormap.js";
import { setting as makeSetting } from "./settings.js";

const SCALE_OPTIONS = [
  ["linear", "Linear"],
  ["log", "Log"],
  ["sqrt", "Square root (√)"],
  ["cbrt", "Cube root (∛)"],
  ["symlog", "Symlog"],
  ["quantile", "Quantile (rank)"],
  ["quantile-classes", "Quantile classes"],
  ["jenks", "Natural breaks (Jenks)"],
];
const RANGE_OPTIONS = [
  ["view", "Reaches in view"],
  ["run", "Whole run"],
];
const RANGES = new Set(RANGE_OPTIONS.map(([v]) => v));
const DEFAULT_SHOW = { variable: true, scale: true, range: false, colormap: true, units: false, legend: true, stats: false };

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function selectRow(id, label, options) {
  const row = el("div", "scale-select-wrap");
  const select = el("select", "select scale-select");
  if (id) select.id = id;
  for (const [v, text] of options) select.append(new Option(text, v));
  if (label) {
    const l = el("label", "scale-label", label);
    if (id) l.htmlFor = id;
    row.append(l);
  }
  row.append(select);
  return { row, select };
}

// Three significant figures, without exponent noise for everyday values.
function fmt(v) {
  if (!Number.isFinite(v)) return "–";
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(2);
  return Number(v.toPrecision(3)).toLocaleString(undefined, { maximumFractionDigits: 3 });
}

// The `setting` component: "variable,scale,colormap,range" in a link.
function displaySetting(key, label, def) {
  return makeSetting({
    key,
    label,
    default: def,
    encode: (v) => [v.variable, v.scale, v.colormap, v.range].join(","),
    decode: (s) => {
      const [variable, scale, colormap, range] = s.split(",");
      if (!variable || !(scale in SCALE_LABELS) || !isColormap(colormap) || !RANGES.has(range)) return undefined;
      return { variable, scale, colormap, range };
    },
    summary: (v) => `${v.variable} · ${SCALE_LABELS[v.scale]} · ${v.colormap}${v.range === "view" ? " · in view" : ""}`,
  });
}

export function variableControl(opts) {
  // A legend-only owner gets just the legend unless it asks for more.
  const show = { ...(opts.legend ? { legend: true } : DEFAULT_SHOW), ...opts.show };
  const dataset = opts.dataset ?? (() => null);
  const colorDataset = opts.colorDataset ?? dataset;
  const variables = () => (typeof opts.variables === "function" ? opts.variables() : opts.variables) ?? [];
  const id = (name) => (opts.idPrefix ? `${opts.idPrefix}${name}` : null);
  const isDiff = () => !!dataset()?.isDiff;

  const init = opts.value ?? {};
  const v = {
    variable: init.variable ?? null,
    scale: init.scale ?? "linear",
    colormap: init.colormap ?? "icefire",
    diffColormap: init.diffColormap ?? "rdbu",
    range: init.range ?? "run",
  };
  const comp = opts.setting
    ? displaySetting(opts.setting, opts.settingLabel ?? opts.setting, {
        variable: v.variable,
        scale: v.scale,
        colormap: v.colormap,
        range: v.range,
      })
    : null;
  if (comp) Object.assign(v, comp.value);
  // The user's (or the link's) variable; v.variable is the one in effect,
  // which differs while the dataset lacks the chosen one.
  let chosen = v.variable;
  let timeIndex = 0;

  // ---- DOM --------------------------------------------------------------
  const root = el("div", "variable-control");
  const buttons = el("div", "variable-selector");
  const scale = selectRow(id("ScaleSelect"), "Color scale", SCALE_OPTIONS);
  const range = selectRow(id("RangeSelect"), "Range", RANGE_OPTIONS);
  const colormap = selectRow(id("ColormapSelect"), null, []);
  const units = selectRow(id("FlowUnitsSelect"), "Flow units", [
    ["cms", "m³/s"],
    ["cfs", "ft³/s"],
  ]);
  const legendBox = el("div", "legend");
  const legendTitle = el("div", "legend-title");
  const legendGradient = el("div", "legend-gradient");
  const legendLabels = el("div", "legend-labels");
  const legendMin = el("span");
  const legendMax = el("span");
  legendLabels.append(legendMin, legendMax);
  legendBox.append(legendTitle, legendGradient, legendLabels);
  const stats = el("div", "vc-stats");

  if (show.variable && opts.variables) root.append(buttons);
  if (show.scale) root.append(scale.row);
  if (show.range) root.append(range.row);
  if (show.colormap) root.append(colormap.row);
  if (show.units) root.append(units.row);
  if (show.legend) root.append(legendBox);
  if (show.stats) root.append(stats);
  opts.mount?.replaceChildren(root);

  // ---- Changes -----------------------------------------------------------
  const value = () => ({
    variable: v.variable,
    scale: v.scale,
    colormap: isDiff() ? v.diffColormap : v.colormap,
    range: v.range,
  });
  // A user's change: saved and linked (a diff's colour map stays out).
  const change = (what) => {
    comp?.set({ variable: chosen, scale: v.scale, colormap: v.colormap, range: v.range });
    opts.onChange?.(value(), what);
    render();
  };
  scale.select.addEventListener("change", () => {
    v.scale = scale.select.value;
    change("scale");
  });
  range.select.addEventListener("change", () => {
    v.range = range.select.value;
    change("range");
  });
  colormap.select.addEventListener("change", () => {
    if (isDiff()) v.diffColormap = colormap.select.value;
    else v.colormap = colormap.select.value;
    change("colormap");
  });
  units.select.addEventListener("change", () => setFlowUnits(units.select.value));
  const offUnits = onFlowUnitsChange(() => render());

  // ---- Rendering ---------------------------------------------------------
  const specOf = (key) => variables().find((x) => x.key === key);

  // The chosen variable if the dataset has it, else the first it has; the
  // choice itself is kept (and saved), so a later run that has it gets it.
  function settleVariable() {
    const list = variables();
    if (!list.length) return;
    const ok = (key) => list.some((x) => x.key === key && !x.disabled);
    v.variable = ok(chosen) ? chosen : (list.find((x) => !x.disabled)?.key ?? chosen);
  }

  function renderButtons() {
    const list = variables();
    buttons.replaceChildren(
      ...list.map((x) => {
        const b = el("button", "var-btn" + (x.key === v.variable ? " active" : ""), x.label);
        b.type = "button";
        b.dataset.var = x.key;
        b.disabled = !!x.disabled;
        b.addEventListener("click", () => {
          if (b.disabled || v.variable === x.key) return;
          v.variable = chosen = x.key;
          change("variable");
        });
        return b;
      }),
    );
  }

  // Display units and a converter for the current variable.
  function display() {
    const key = () => v.variable;
    const spec = specOf(v.variable) ?? {};
    const u = spec.units ?? "";
    const s = spec.scale ?? 1;
    const o = spec.offset ?? 0;
    return {
      units: displayUnits(u),
      show: (x) => toDisplay(x * s + o, u),
      // A sum of n values: the offset counts n times.
      total: (sum, n) => toDisplay(sum * s + n * o, u),
      label: spec.label ?? key(),
    };
  }

  function legend() {
    if (opts.legend) return opts.legend();
    const ds = colorDataset();
    const data = dataset();
    if (!data || !v.variable) return null;
    const { label, units: u, show: conv } = display();
    const b = ds?.bounds?.[v.variable];
    const scaleNote = v.scale === "linear" ? "" : ` · ${SCALE_LABELS[v.scale]}`;
    const unitNote = u ? ` (${u})` : "";
    return {
      title: data.isDiff
        ? `${label} diff${unitNote}${scaleNote}${data.diffLabel ? ` — ${data.diffLabel}` : ""}`
        : `${label}${unitNote}${scaleNote}`,
      min: b ? conv(b.min).toFixed(2) : "–",
      max: b ? conv(b.max).toFixed(2) : "–",
      colors: colormapColors(value().colormap, data.isDiff),
    };
  }

  function renderLegend() {
    const l = legend();
    legendBox.hidden = !l;
    if (!l) return;
    legendTitle.textContent = l.title;
    legendGradient.style.background = colormapGradient(l.colors);
    legendMin.textContent = l.min;
    legendMax.textContent = l.max;
  }

  // Over the colour range's data (the view's stand-in when the range is
  // the view): min / median / p95 / max. At the current step, over every
  // feature: the mean, total and count with data.
  function renderStats() {
    const data = dataset();
    const ds = colorDataset();
    if (!data || !ds || !v.variable || !data.matrices?.[v.variable]) {
      stats.replaceChildren();
      return;
    }
    const { units: u, show: conv, total } = display();
    const unit = u ? ` ${u}` : "";
    const samples = resultSamples(ds, v.variable);
    const b = ds.bounds?.[v.variable];
    const overall = el("div", "vc-stats-row");
    overall.append(
      el("span", "vc-stats-label", v.range === "view" && ds !== data ? "In view" : "Whole run"),
      el(
        "span",
        "vc-stats-values",
        samples.length
          ? `min ${fmt(conv(b?.min ?? samples[0]))} · median ${fmt(conv(quantileOf(samples, 0.5)))} · p95 ${fmt(conv(quantileOf(samples, 0.95)))} · max ${fmt(conv(b?.max ?? samples[samples.length - 1]))}${unit}`
          : "no data",
      ),
    );
    const t = Math.min(Math.max(0, timeIndex), data.nTimes - 1);
    const { sum, count } = stepTotals(data, v.variable);
    const n = count[t];
    const now = el("div", "vc-stats-row");
    now.append(
      el("span", "vc-stats-label", "This step"),
      el(
        "span",
        "vc-stats-values",
        n
          ? `mean ${fmt(conv(sum[t] / n))} · total ${fmt(total(sum[t], n))}${unit} · ${n.toLocaleString()} with data`
          : "no data at this step",
      ),
    );
    stats.replaceChildren(overall, now);
  }

  function render() {
    const data = dataset();
    if (show.variable && opts.variables) renderButtons();
    scale.select.value = v.scale;
    range.select.value = v.range;
    if (show.colormap) fillColormapSelect(colormap.select, !!data?.isDiff, value().colormap);
    units.select.value = flowUnits();
    if (show.legend) renderLegend();
    if (show.stats) renderStats();
  }

  const api = {
    root,
    get value() {
      return value();
    },
    // The dataset changed (a run loaded, rows landed, the view refit). A
    // variable the dataset lacks is switched first, so the owner can paint
    // with the returned value.
    refresh() {
      settleVariable();
      render();
      return value();
    },
    setTime(i) {
      timeIndex = i;
      if (show.stats) renderStats();
    },
    legend,
    destroy() {
      offUnits();
    },
  };
  settleVariable();
  render();
  return api;
}

