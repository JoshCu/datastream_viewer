// The HUC boundaries plugin: hydrologic unit outlines from huc.pmtiles, a
// layer entry per level, their hover section and search provider.
export default {
  id: "huc",
  title: "HUC Boundaries",
  description: "Hydrologic unit outlines at six levels, with hover names and search",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 7l6-3 9 2 2 8-5 6-8-1-5-5z" /><path d="M10 4l1 8-8 1M11 12l6 2 4 0M11 12l-1 7" /></svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  setup: () => import("./plugin.js"),
  workerTasks: { names: "worker/hucindex.js", bounds: "worker/hucindex.js" },
  // Its group in the layers menu: the header eye hides every level and
  // brings the same set back, or these when nothing was hidden by it.
  layerGroup: { label: "HUC boundaries", order: 20, eye: true, defaults: ["huc2", "huc4", "huc8"] },
};
