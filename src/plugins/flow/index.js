// The flow particles plugin: runoff traced down the DEM as wind-map-style
// particles. Its settings (and the erosion plugin's, which the particles
// read) are its state.js; erosion drives it through its service.
export default {
  id: "flow",
  title: "Flow Particles (DEM runoff)",
  description: "Runoff traced down the terrain as particles, like a wind map",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 4c4 0 5 4 9 4s5-4 9-4" /><path d="M3 11c4 0 5 4 9 4s5-4 9-4" /><path d="M12 15v6" /><polyline points="9 18 12 21 15 18" /></svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  setup: () => import("./plugin.js"),
  // Not a parse-pool task: worker/fieldtask.js is a DEM worker task module,
  // passed to the field's DEM worker by URL (ctx.url).
  layerGroup: { label: "Flow", order: 40 },
};
