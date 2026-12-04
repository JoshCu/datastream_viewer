// The particle erosion plugin: the flow particles share speed, erode and
// deposit, editing the map's DEM tiles; plus the terrain brushes and reset.
// A panel driving the flow plugin's service.
export default {
  id: "erosion",
  title: "Particle Erosion",
  description: "Flow particles that erode and deposit, and brushes to raise, lower or rain on the terrain",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 20l6-10 4 6 3-4 7 8z" /><path d="M14 5c1.5 0 2 1.5 3.5 1.5S19 5 21 5" /></svg>`,
  requires: ["flow"],
  optional: [],
  panel: "panel.html",
  css: "panel.css",
  setup: () => import("./plugin.js"),
};
