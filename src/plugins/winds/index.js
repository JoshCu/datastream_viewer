// The winds aloft plugin: Open-Meteo hourly pressure-level winds for one
// point (docs/plugins.md, the step 6 pilot).
export default {
  id: "winds",
  title: "Winds Aloft",
  description: "Hourly winds on pressure levels for one point, from Open-Meteo",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 8h11a3 3 0 1 0-3-3" /><path d="M3 12h16a3 3 0 1 1-3 3" /><path d="M3 16h7" /></svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  css: "panel.css",
  setup: () => import("./plugin.js"),
};
