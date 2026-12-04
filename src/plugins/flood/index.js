// The flood plugin: a flat water level over the 3D terrain, and the flood
// map from the loaded run (HAND on the DEM service).
export default {
  id: "flood",
  title: "Flood mapping",
  description: "A water level over the terrain, or the loaded run's flooding by HAND",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 7c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0" /><path d="M2 12c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0" /><path d="M2 17c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0" /></svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  css: "panel.css",
  setup: () => import("./plugin.js"),
  // Not a parse-pool task: worker/handtask.js is a DEM worker task module,
  // passed to its own DEM worker by URL (ctx.url).
  layerGroup: { label: "Flood", order: 30 },
};
