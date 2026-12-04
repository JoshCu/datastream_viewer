// The forcing plugin: ngen forcing files painted on the catchments, fetched
// on demand with range requests from an S3 cycle or read from dropped files;
// a catchment's forcings in the hydrograph.
export default {
  id: "forcing",
  title: "Forcings",
  description: "ngen forcing files on the catchments, and a catchment's forcings in the hydrograph",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"> <path d="M20 17.58A5 5 0 0 0 18 8h-1.26A8 8 0 1 0 4 16.25" /> <line x1="8" y1="16" x2="8" y2="20" /> <line x1="12" y1="18" x2="12" y2="22" /> <line x1="16" y1="16" x2="16" y2="20" /> </svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  css: "panel.css",
  setup: () => import("./plugin.js"),
  workerTasks: { layout: "worker/forcing.js", rows: "worker/forcing.js" },
};
