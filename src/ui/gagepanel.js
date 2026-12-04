// ====================================================================
// Gage click panel: the gage's USGS station details. Observed discharge is
// charted against every loaded run in the hydrograph dock.
// ====================================================================
import { siteFromGageFeature, runReachOfGage } from "../map/gages.js";
import { state } from "../state.js";
import { fetchGageMeta } from "../data/usgs.js";
import { reachSetOf } from "../config.js";
import { labeledRow, fmtDay } from "./dom.js";
import { openHydrograph } from "./hydrograph.js";

// Bumped per click so a slow response for an earlier gage can't paint over
// the panel for the one clicked most recently.
let requestSeq = 0;

export async function showGageInfo(feature) {
  const site = siteFromGageFeature(feature);
  const reachId = runReachOfGage(feature);
  if (reachId == null) return;
  const seq = ++requestSeq;

  document.getElementById("info-id").textContent = `USGS-${site}`;
  const content = document.getElementById("info-content");
  content.replaceChildren(labeledRow("Reach", reachSetOf(state.data).label(reachId, state.data)));
  document.getElementById("info-panel").classList.add("visible");

  openHydrograph({ reachId, site });

  let meta;
  try {
    meta = await fetchGageMeta(site);
  } catch {
    if (seq === requestSeq) content.append(labeledRow("Station", "No USGS metadata"));
    return;
  }
  if (seq !== requestSeq) return;
  if (meta.name) content.append(labeledRow("Station", meta.name));
  if (meta.siteType) content.append(labeledRow("Type", meta.siteType));
  if (meta.drainageArea != null) {
    content.append(labeledRow("Drainage", `${meta.drainageArea.toLocaleString()} mi²`));
  }
  if (meta.flow) {
    content.append(
      labeledRow(
        "Q record",
        `${fmtDay(meta.flow.beginMs)} → ${fmtDay(meta.flow.endMs)}`,
      ),
    );
  } else {
    content.append(labeledRow("Discharge", "not continuous"));
  }
}

// The info panel with a title and rows, for a gage with no run reach to
// chart against (the USGS plugin's station panel).
export function openInfoPanel(title, rows) {
  ++requestSeq; // a gage lookup still in flight mustn't paint over this
  document.getElementById("info-id").textContent = title;
  document.getElementById("info-content").replaceChildren(...rows);
  document.getElementById("info-panel").classList.add("visible");
}
