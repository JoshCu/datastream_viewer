// The NEXRAD plugin: Level II volume scans from the public Unidata bucket
// as deck.gl 3D point clouds, one per chosen station.
export default {
  id: "nexrad",
  title: "NEXRAD Radar (3D)",
  description: "Radar volume scans as 3D point clouds, one per station",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="2" /><path d="M16.24 7.76a6 6 0 0 1 0 8.49" /><path d="M7.76 16.24a6 6 0 0 1 0-8.49" /><path d="M19.07 4.93a10 10 0 0 1 0 14.14" /><path d="M4.93 19.07a10 10 0 0 1 0-14.14" /></svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  css: "panel.css",
  setup: () => import("./plugin.js"),
  workerTasks: { decode: "worker/nexrad.js" },
  // Where the core group sat, between Flow and Annotations.
  layerGroup: { label: "NEXRAD", order: 45 },
};
