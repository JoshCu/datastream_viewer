// The export plugin: the map as a PNG at a chosen zoom, with a frame, grid,
// north arrow, scale bar and legends.
export default {
  id: "export",
  title: "Export Image",
  description: "Save an area of the map as a PNG, with a grid, scale bar and legends",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  css: "panel.css",
  setup: () => import("./plugin.js"),
};
