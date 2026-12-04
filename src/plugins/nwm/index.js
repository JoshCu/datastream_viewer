// The NWM plugin: operational channel_rt runs loaded onto the NWM flowlines
// (the NWM Forecast panel), and the retrospective 3.0 in the hydrograph.
export default {
  id: "nwm",
  title: "NWM Forecast",
  description: "Operational NWM runs on the NWM flowlines, and the retrospective 3.0 in the hydrograph",
  icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"> <path d="M3,18V6l7,12V6" /> <path d="M14,19c2-2,2-5,4-7s2-4,3-6" /> </svg>`,
  requires: [],
  optional: [],
  panel: "panel.html",
  setup: () => import("./plugin.js"),
  workerTasks: { sizes: "worker/nwm.js", hour: "worker/nwm.js", retro: "worker/retro.js" },
};
