// ====================================================================
// The search box's USGS rows (ctx.search.add): river groups from the
// catalog ("tom bigbee" → Tombigbee River, its gages listed under it; Enter
// frames them all) and sites by fuzzy name or site-number prefix.
//
// Orders: the best group with its gages, and an exact site number, 10 (above
// the HUC rows' 20); other groups and sites 30. The core keeps the catchment
// (0) and the direct lookup of a site number the catalog lacks (40).
// ====================================================================
import { OBS_TYPES } from "./constants.js";
import { getCatalog, loadUsgsCatalog, searchCatalog, siteTypes } from "./catalog.js";
import { parseSearch } from "../../map/search.js";

function groupRow(group, order) {
  return {
    order,
    text: group.label,
    sub: `${group.states ? `${group.states} · ` : ""}${group.sites.length} gages`,
    className: "group",
    dotClass: "river",
    run(search) {
      search.setText(group.label);
      search.points(group.sites.map((s) => [s.lon, s.lat]));
      search.setStatus(`${group.sites.length} gages on the ${group.label}`);
    },
  };
}

function siteRow(site, order, member = false) {
  const [first] = siteTypes(site, site.active);
  return {
    order,
    text: site.name,
    sub: site.no,
    title: `${site.id}${site.active ? "" : " (not reporting)"}`,
    color: first != null ? OBS_TYPES[first].color : "#888",
    className: [member && "member", !site.active && "inactive"].filter(Boolean).join(" "),
    run(search) {
      search.setText(site.name);
      return search.gage(site.id);
    },
  };
}

export const searchProvider = {
  order: 10,
  // Searching wants the catalog: load it in case the startup load failed
  // or hasn't begun, and redo the rows once it's in.
  open(refresh) {
    if (!getCatalog()) loadUsgsCatalog().then(() => getCatalog() && refresh());
  },
  suggest(text) {
    if (!getCatalog()) return [{ note: "USGS site list loading…", order: 50 }];
    const parsed = parseSearch(text);
    const { groups, sites } = searchCatalog(text);
    const [top, ...otherGroups] = groups;
    const out = [];
    const listed = new Set();
    if (top) {
      out.push(groupRow(top, 10));
      for (const site of top.sites) {
        out.push(siteRow(site, 10, true));
        listed.add(site);
      }
    }
    const exact = sites.find((s) => s.no === parsed?.site);
    if (exact && !listed.has(exact)) {
      out.push(siteRow(exact, 10));
      listed.add(exact);
    }
    for (const group of otherGroups) out.push(groupRow(group, 30));
    for (const site of sites) if (!listed.has(site)) out.push(siteRow(site, 30));
    return out;
  },
};
