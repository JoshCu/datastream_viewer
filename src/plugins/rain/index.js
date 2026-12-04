// The rainfall plugin: MRMS, IMERG Late and CHIRPS final from dynamical.org
// on the map (cells or catchment means, a timeline track) and at a point in
// the hydrograph.
export default {
  id: "rain",
  title: "Rainfall",
  description: "Gridded rainfall from dynamical.org: MRMS, IMERG Late, CHIRPS",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" /></svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  css: "panel.css",
  setup: () => import("./plugin.js"),
  workerTasks: { meta: "worker/rain.js", sizes: "worker/rain.js", tile: "worker/rain.js" },
};
