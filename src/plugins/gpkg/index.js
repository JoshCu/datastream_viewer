// The GeoPackages plugin: local .gpkg files on the map, per session.
export default {
  id: "gpkg",
  title: "GeoPackages",
  description: "Drop .gpkg files to show their feature tables on the map",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5z" /><path d="M3 13l9 5 9-5" /><path d="M3 17.5l9 5 9-5" /></svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  css: "panel.css",
  setup: () => import("./plugin.js"),
  workerTasks: { gpkg: "worker/gpkg.js" },
};
