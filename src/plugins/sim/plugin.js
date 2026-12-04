// ====================================================================
// The live routing plugin (docs/plugins.md): network.js drives the wasm
// network in sim.worker.js and paints it, brush.js adds water, rain.js feeds
// forcing precipitation. This wires them up and adds the map-bottom quick
// controls (mobile, where the sidebar is hidden to see the map).
// ====================================================================
import { setupSimPanel, stopSim } from "./network.js";
import { setupBrush } from "./brush.js";
import { setupSimRain } from "./rain.js";

const CONTROLS = `
  <div class="sim-map-controls" id="simMapControls">
    <button class="sim-map-btn" id="simMapPlayBtn" title="Pause simulation">
      <svg class="icon-pause" viewBox="0 0 24 24" fill="currentColor" stroke="none">
        <rect x="6" y="4" width="4" height="16" />
        <rect x="14" y="4" width="4" height="16" />
      </svg>
      <svg class="icon-play" viewBox="0 0 24 24" fill="currentColor" stroke="none">
        <polygon points="5 3 19 12 5 21 5 3" />
      </svg>
    </button>
    <button class="sim-map-btn" id="simMapResetBtn" title="Drain all water">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round" stroke-linejoin="round">
        <polyline points="1 4 1 10 7 10" />
        <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
      </svg>
    </button>
    <button class="sim-map-btn" id="simMapBrushBtn" title="Brush: drag on the map to add water">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 2.7s-6 6.6-6 11.3a6 6 0 0 0 12 0c0-4.7-6-11.3-6-11.3z" />
      </svg>
    </button>
  </div>`;

export default function setup(ctx) {
  const tpl = document.createElement("template");
  tpl.innerHTML = CONTROLS.trim();
  const controls = tpl.content.firstElementChild;
  document.getElementById("map").after(controls);
  setupSimPanel(ctx);
  setupBrush(ctx);
  setupSimRain(ctx);
  ctx.onOff(() => {
    stopSim();
    controls.remove();
  });
}
