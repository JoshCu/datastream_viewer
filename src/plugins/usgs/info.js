// ====================================================================
// A site's station panel (a click on its dot, or picked in search): its
// details and, per observation type, the span of its record, in the core's
// info panel. With no run reach to chart against, there's no hydrograph.
// ====================================================================
import { OBS_TYPES } from "./constants.js";
import { getCatalog, siteTypes } from "./catalog.js";
import { labeledRow, fmtDay } from "../../ui/dom.js";
import { openInfoPanel } from "../../ui/gagepanel.js";

export function showSiteInfo(id) {
  const site = getCatalog()?.byId.get(id);
  if (!site) return false;
  const rows = [labeledRow("Station", site.name)];
  if (site.siteType) rows.push(labeledRow("Type", site.siteType));
  if (!site.active) rows.push(labeledRow("Status", "not reporting"));
  if (site.area != null) rows.push(labeledRow("Drainage", `${site.area.toLocaleString()} mi²`));
  const { params } = getCatalog();
  for (const t of siteTypes(site)) {
    let begin = Infinity;
    let end = -Infinity;
    for (const [p, b, e] of site.series) {
      if (params[p].type !== t) continue;
      if (b != null && b < begin) begin = b;
      if (e != null && e > end) end = e;
    }
    const span = Number.isFinite(begin) ? `${fmtDay(begin)} → ${fmtDay(end)}` : "-";
    rows.push(labeledRow(OBS_TYPES[t].label, span));
  }
  if (site.id.startsWith("USGS-")) {
    const link = document.createElement("a");
    link.className = "info-link";
    link.href = `https://waterdata.usgs.gov/monitoring-location/${site.id}/`;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = "USGS station page ↗";
    rows.push(link);
  }
  openInfoPanel(site.id, rows);
  return true;
}
