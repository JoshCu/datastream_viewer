// ====================================================================
// The NWM retrospective 3.0 as a hydrograph provider (data/retro.js): for an
// NWM reach, a date range, its download size (HEAD per chunk) and a Load
// that adds the retrospective as one more line on main. The range is kept
// across reaches; it defaults to the record's last three months. Moves to
// the NWM plugin with it.
// ====================================================================
import { RETRO_COLOR, RETRO_VARIABLES } from "../config.js";
import { retroEstimate, retroSeries } from "../data/retro.js";
import { addHydrographProvider } from "./hydrograph.js";
import { dateInput, dateRangeMs, fmtMB, hydroButton, hydroRow, hydroNote } from "./hydrosection.js";

const range = { from: "2022-11-01", to: "2023-01-31" };
let loaded = null; // { reachId, variable, label, times, values }
let estimateSeq = 0;

function build(el, target, api) {
  const from = dateInput(range.from, "From (UTC)", { min: "1979-02-01", max: "2023-01-31" });
  const to = dateInput(range.to, "To (UTC)", { min: "1979-02-01", max: "2023-01-31" });
  const load = hydroButton("Load");
  const note = hydroNote();
  const dash = document.createElement("span");
  dash.textContent = "–";
  el.append(hydroRow(from, dash, to), hydroRow(load, note));

  const variable = api.variable();
  let timer = null;
  const estimate = async () => {
    const seq = ++estimateSeq;
    if (!RETRO_VARIABLES[variable]) {
      load.disabled = true;
      note.textContent = "Flow and velocity only";
      return;
    }
    const win = dateRangeMs(from, to);
    if (!win) {
      load.disabled = true;
      note.textContent = "Pick a date range";
      return;
    }
    load.disabled = false;
    note.textContent = "Measuring…";
    try {
      const { chunks, bytes } = await retroEstimate(target.reachId, variable, ...win);
      if (seq !== estimateSeq) return;
      note.textContent = chunks
        ? `${chunks} chunk${chunks === 1 ? "" : "s"} · ${fmtMB(bytes)}`
        : "Outside the record (1979-02 to 2023-01)";
      load.disabled = !chunks;
    } catch (err) {
      if (seq === estimateSeq) note.textContent = err.message;
    }
  };
  for (const input of [from, to]) {
    input.addEventListener("change", () => {
      range.from = from.value;
      range.to = to.value;
      clearTimeout(timer);
      timer = setTimeout(estimate, 250);
    });
  }
  estimate();

  load.addEventListener("click", async () => {
    const win = dateRangeMs(from, to);
    if (!win || !RETRO_VARIABLES[variable]) return;
    load.disabled = true;
    note.textContent = "Loading…";
    try {
      const r = await retroSeries(target.reachId, variable, ...win);
      loaded = { reachId: target.reachId, variable, label: "NWM retrospective 3.0", times: r.times, values: r.values };
      if (!api.current(target)) return;
      note.textContent = `Loaded ${r.chunks} chunk${r.chunks === 1 ? "" : "s"} · ${fmtMB(r.bytes)}`;
      api.update({ fit: true });
    } catch (err) {
      console.error("Retrospective load error:", err);
      note.textContent = err.message;
    } finally {
      load.disabled = false;
    }
  });
}

export function setupRetroHydro() {
  addHydrographProvider({
    id: "retro",
    order: 10,
    applies: (t) => t.reaches === "nwm",
    emptyHint: "load the NWM retrospective (right)",
    section: { title: "NWM retrospective 3.0", build },
    series(target, { variable }) {
      const r = loaded;
      if (!r || r.reachId !== target.reachId || r.variable !== variable) return [];
      return [{ key: "retro", label: r.label, color: RETRO_COLOR, times: r.times, values: r.values }];
    },
  });
}
