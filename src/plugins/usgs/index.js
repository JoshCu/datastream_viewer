// The USGS gages plugin: every USGS site with a continuous record, coloured
// and filtered by what it observes, with its density, search provider and
// the catalog lookups the core's gage tooltip and run gages use.
export default {
  id: "usgs",
  title: "USGS Gages",
  description: "Every USGS site with a continuous record, filtered by what it observes, and their density",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3" /><circle cx="12" cy="12" r="8" /></svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  css: "panel.css",
  setup: () => import("./plugin.js"),
  workerTasks: { catalog: "worker/usgscatalog.js" },
  // Right after the core's Gages group.
  layerGroup: { label: "USGS", order: 3 },
};
