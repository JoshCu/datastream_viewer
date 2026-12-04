// ====================================================================
// Rainfall at a point as a hydrograph provider: one grid cell's series from
// a dynamical.org product, on the "rain" plot above main. Nothing is fetched
// until Load, so opening a reach stays free. The cell is the target's point
// (the middle of the reach's geometry in the loaded tiles, else its gage).
// ====================================================================
import { RAIN_COLOR, RAIN_CONFIRM_BYTES, RAIN_PRODUCTS } from "../config.js";
import { loadRainSeries, planRainSeries } from "../data/rain.js";
import { addHydrographProvider, defineHydrographPlot } from "../ui/hydrograph.js";
import {
  DAY_MS,
  dateInput,
  dateRangeMs,
  fmtMB,
  hydroButton,
  hydroNote,
  hydroRow,
  hydroSelect,
  isoDay,
} from "../ui/hydrosection.js";
import { renderRainCredit } from "./credit.js";

const sameTarget = (a, b) => a.reachId === b.reachId && a.reaches === b.reaches;

let product = Object.keys(RAIN_PRODUCTS)[0];
let dates = null; // { from, to } once the user has picked their own
let loaded = null; // { target, label, units, times, values }

function build(el, target, api) {
  const select = hydroSelect(
    Object.entries(RAIN_PRODUCTS).map(([key, p]) => [key, p.name]),
    product,
    "Rainfall product",
  );
  const from = dateInput("", "From (UTC)");
  const to = dateInput("", "To (UTC)");
  const dash = document.createElement("span");
  dash.textContent = "–";
  const load = hydroButton("Load");
  const note = hydroNote();
  const credit = document.createElement("p");
  credit.className = "hydro-compare-hint rain-credit";
  el.append(hydroRow(select), hydroRow(from, dash, to), hydroRow(load, note), credit);

  // The user's own dates, else what's charted, else the product's usual window.
  const syncDates = () => {
    renderRainCredit(credit, product);
    if (dates) {
      from.value = dates.from;
      to.value = dates.to;
      return;
    }
    const days = RAIN_PRODUCTS[product].defaultDays;
    const [a, b] = api.window() ?? [Date.now() - days * DAY_MS, Date.now()];
    from.value = isoDay(a);
    to.value = isoDay(b);
  };
  syncDates();
  select.addEventListener("change", () => {
    product = select.value;
    dates = null;
    syncDates();
  });
  for (const input of [from, to]) {
    input.addEventListener("change", () => {
      dates = { from: from.value, to: to.value };
    });
  }

  load.addEventListener("click", async () => {
    const win = dateRangeMs(from, to);
    if (!win) {
      note.textContent = "Pick a date range";
      return;
    }
    const [variable, info] = Object.entries(RAIN_PRODUCTS[product].variables)[0];
    const name = RAIN_PRODUCTS[product].name;
    load.disabled = true;
    try {
      note.textContent = "Measuring…";
      const point = await api.point();
      if (!point) throw new Error("This reach isn't in the loaded tiles; pan to it");
      const plan = await planRainSeries({ product, variable, lon: point[0], lat: point[1], fromMs: win[0], toMs: win[1] });
      if (plan.bytes > RAIN_CONFIRM_BYTES && !confirm(`Rainfall here means ${fmtMB(plan.bytes)} to download. Continue?`)) {
        note.textContent = "Cancelled";
        return;
      }
      note.textContent = `Loading ${fmtMB(plan.bytes)}…`;
      const r = await loadRainSeries(plan);
      loaded = { target, label: `${name} ${info.label.toLowerCase()}`, units: info.units, times: r.times, values: r.values };
      if (!api.current(target)) return;
      note.textContent = `Loaded ${fmtMB(r.bytes)}, cell at ${point[1].toFixed(2)}, ${point[0].toFixed(2)}`;
      api.update({ fit: true });
    } catch (err) {
      console.error("Rainfall load error:", err);
      note.textContent = err.message;
    } finally {
      load.disabled = false;
    }
  });
}

export function setupRainHydro() {
  defineHydrographPlot({ id: "rain", label: "Rain", units: "mm/h", kind: "bar", height: 0.24 });
  addHydrographProvider({
    id: "rain",
    order: 30,
    // Grid cells are already a gridded product.
    applies: (t) => t.reaches !== "grid",
    section: { title: "Rainfall here", build },
    series(target) {
      if (!loaded || !sameTarget(loaded.target, target)) return [];
      const { label, units, times, values } = loaded;
      return [{ plot: "rain", key: "rain", label, units, color: RAIN_COLOR, times, values }];
    },
  });
}
