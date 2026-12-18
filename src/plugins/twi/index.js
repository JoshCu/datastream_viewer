// The wetness index plugin: topographic wetness index per catchment from
// the map's DEM tiles, binned into colours on the catchments.
export default {
  id: "twi",
  title: "Wetness Index (TWI)",
  description: "Topographic wetness index per catchment, from the DEM",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3c3 4 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 3-7 6-11z" /><path d="M3 21h18" /></svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  css: "panel.css",
  setup: () => import("./plugin.js"),
  // Not a parse-pool task: worker/twitask.js is a DEM worker task module,
  // passed to its DEM workers by URL (ctx.url).
  layerGroup: { label: "Wetness index", order: 45 },
};
