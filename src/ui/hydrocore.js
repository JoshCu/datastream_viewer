// ====================================================================
// The core's hydrograph providers (ui/hydrograph.js): every loaded run's
// series for the reach, and the gage's USGS observations, which the runs
// are scored against.
// ====================================================================
import { SERIES_COLORS, SERIES_OVERFLOW_COLOR, OBS_COLOR, reachSetOf } from "../config.js";
import { seriesAt } from "../data/access.js";
import { listSources, onSourcesChange } from "../data/sources.js";
import { fetchGageFlow } from "../data/usgs.js";
import { addHydrographProvider, refreshHydrograph } from "./hydrograph.js";

// One series per loaded run that contains the reach, in epoch ms, with the
// fill value mapped to NaN. Ids are only comparable within one network (a
// grid cell number can equal a wb-N or a COMID), and seriesAt returns null
// for a reach a run doesn't have and for a run with no absolute clock:
// neither can share the axis.
function runSeries(target, { variable }) {
  const out = [];
  for (const src of listSources()) {
    if (reachSetOf(src.dataset).key !== target.reaches) continue;
    const series = seriesAt(src.dataset, target.reachId, variable);
    if (!series) continue;
    const overflow = src.slot >= SERIES_COLORS.length;
    out.push({
      key: src.key,
      label: src.label,
      color: overflow ? SERIES_OVERFLOW_COLOR : SERIES_COLORS[src.slot],
      dashed: overflow,
      times: series.times,
      values: series.values,
    });
  }
  return out;
}

// The gage's discharge over what the runs cover (a multi-year window is
// fetched a year at a time).
async function usgsSeries(target, { variable, window, status, current }) {
  if (variable !== "flow") {
    status("USGS observations are discharge only");
    return [];
  }
  const win = window();
  if (!win) return [];
  status("Fetching USGS observations…");
  let obs;
  try {
    obs = await fetchGageFlow(target.site, win[0], win[1], {
      onProgress: (done, total) => {
        if (current() && total > 1 && done < total) status(`Fetching USGS observations… ${done} / ${total} years`);
      },
    });
  } catch (err) {
    status(`USGS: ${err.message}`);
    return [];
  }
  if (!obs.times.length) {
    status("No USGS observations in this window");
    return [];
  }
  status(
    `${obs.times.length.toLocaleString()} observations` +
      (obs.fromCache ? " (cached)" : "") +
      (obs.failed ? ` · ${obs.failed} of ${obs.windows} years failed to load` : ""),
  );
  return [
    {
      key: "obs",
      label: `USGS-${target.site} observed`,
      color: OBS_COLOR,
      reference: true,
      times: obs.times,
      values: obs.values,
    },
  ];
}

export function setupCoreHydroProviders() {
  addHydrographProvider({ id: "runs", order: 0, series: runSeries });
  addHydrographProvider({ id: "usgs", order: 100, applies: (t) => !!t.site, series: usgsSeries });
  // A run loaded or removed while the dock is open: re-chart the same place.
  onSourcesChange(() => refreshHydrograph());
}
