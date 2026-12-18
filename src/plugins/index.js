// ====================================================================
// The plugins the app knows, in sidebar order (docs/plugins.md). Each is
//   { id, load: () => import("./<id>/index.js"), enabled: true, after? }
// `load` imports the manifest (small: `setup` is its own lazy import),
// `enabled` is whether it's on for someone who never chose, and `after` is
// the id of the sidebar panel its panel goes after (default: the end).
// The ids are known before any manifest loads, so the `plugins` setting can
// resolve at boot. A manifest's panel / css / workerTasks paths are relative
// to its folder (see pluginUrl in host.js).
// ====================================================================
export default [
  { id: "nwm", load: () => import("./nwm/index.js"), enabled: true, after: "uploadPanel" },
  { id: "rain", load: () => import("./rain/index.js"), enabled: true, after: "nwmPanel" },
  { id: "forcing", load: () => import("./forcing/index.js"), enabled: true, after: "rainPanel" },
  { id: "usgs", load: () => import("./usgs/index.js"), enabled: true, after: "forcingPanel" },
  { id: "gpkg", load: () => import("./gpkg/index.js"), enabled: true, after: "usgsPanel" },
  { id: "huc", load: () => import("./huc/index.js"), enabled: true, after: "stylePanel" },
  { id: "winds", load: () => import("./winds/index.js"), enabled: true, after: "hucPanel" },
  { id: "flood", load: () => import("./flood/index.js"), enabled: true, after: "windsPanel" },
  { id: "flow", load: () => import("./flow/index.js"), enabled: true, after: "floodPanel" },
  { id: "erosion", load: () => import("./erosion/index.js"), enabled: true, after: "flowPanel" },
  { id: "twi", load: () => import("./twi/index.js"), enabled: true, after: "erosionPanel" },
  { id: "export", load: () => import("./export/index.js"), enabled: true, after: "annotPanel" },
  { id: "nexrad", load: () => import("./nexrad/index.js"), enabled: true, after: "twiPanel" },
  { id: "sim", load: () => import("./sim/index.js"), enabled: true, after: "nexradPanel" },
];
