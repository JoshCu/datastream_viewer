// The live routing plugin: Muskingum-Cunge in wasm over the reaches on
// screen, fed by a lateral-inflow brush and, with the forcing plugin, rain.
export default {
  id: "sim",
  title: "Live Routing (experimental)",
  description: "Route water down the rivers on screen, added with a brush or from forecast rain",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2.7C12 2.7 5 10 5 15a7 7 0 0 0 14 0c0-5-7-12.3-7-12.3z" /></svg>`,
  requires: [],
  optional: ["forcing"],
  panel: "panel.html",
  css: "panel.css",
  setup: () => import("./plugin.js"),
  layerGroup: { label: "Live routing", order: 10 },
};
