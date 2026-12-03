// ====================================================================
// Flow particles panel: the particles' settings (flowState, state.js). The
// particles themselves are a layer entry, "Particles" in the layers menu.
// ====================================================================
import { map, flowState } from "../state.js";
import { colormapColors, colormapGradient } from "../color/colormaps.js";
import { fillColormapSelect } from "./colormap.js";
import { layerEntry, layerGroup } from "../map/layers.js";
import { setStatus } from "./panels.js";
import { bindSlider } from "./sliders.js";
import {
  onFlowStatus,
  refreshFlowField,
  scheduleFlowField,
  clearFlowField,
} from "../flow/field.js";
import {
  startFlowParticles,
  stopFlowParticles,
  resetFlowParticles,
  restartFlowParticles,
  resizeFlowTrail,
  setFlowColormap,
  updateFlowCells,
  rebuildSpawnGrid,
} from "../flow/particles.js";
import { applyFlowDebug } from "../flow/debug.js";

const $ = (id) => document.getElementById(id);

function syncLegend() {
  $("flowLegendGradient").style.background = colormapGradient(colormapColors(flowState.colormap));
  const byArea = flowState.colorBy === "acc";
  $("flowLegendMin").textContent = byArea ? "Hillslope" : "Slow";
  $("flowLegendMax").textContent = byArea ? "Big river" : "Fast";
}

function bindSelect(id, key, apply, parse = String) {
  const select = $(id);
  select.value = String(flowState[key]);
  select.addEventListener("change", () => {
    flowState[key] = parse(select.value);
    apply?.();
  });
}

let particles = null; // the layer entry (setupFlowPanel)

// The particles' entry, for erosion, which needs them running.
export const flowParticles = () => particles;

function setFlowActive(on) {
  if (on === flowState.active) return;
  flowState.active = on;
  if (on) {
    startFlowParticles().catch((err) => {
      // deck.gl didn't load (offline, CDN blocked): nothing would draw.
      flowState.active = false;
      clearFlowField();
      setStatus("error", `${err.message}. Hide and show the particles to retry.`, "flow");
      particles.set(false);
    });
    refreshFlowField();
  } else {
    stopFlowParticles();
    clearFlowField();
  }
  applyFlowDebug();
}

export function setupFlowPanel() {
  onFlowStatus(({ kind, text }) => setStatus(kind, text, "flow"));

  bindSlider(flowState, "flowCount", "count", (v) => `${v / 1000}k`, resetFlowParticles);
  bindSlider(flowState, "flowSpeed", "speed", (v) => v.toFixed(1));
  bindSlider(flowState, "flowMomentum", "momentum", (v) => v.toFixed(2));
  bindSlider(flowState, "flowTrail", "trail", (v) => `${v}`, resizeFlowTrail);
  bindSlider(flowState, "flowWidth", "width", (v) => `${v}px`);
  bindSlider(flowState, "flowOpacity", "opacity", (v) => v.toFixed(2));
  bindSelect("flowSpeedModel", "speedModel", updateFlowCells);
  bindSelect("flowColorBy", "colorBy", () => {
    updateFlowCells();
    syncLegend();
  });
  fillColormapSelect($("flowColormap"), false, flowState.colormap);
  bindSelect("flowColormap", "colormap", () => {
    setFlowColormap();
    syncLegend();
  });
  bindSelect("flowDetail", "detail", () => refreshFlowField(true), Number);
  bindSelect("flowDebug", "debug", applyFlowDebug);
  bindSelect("flowCompute", "compute", restartFlowParticles);
  syncLegend();

  map.on("moveend", () => {
    if (!flowState.active) return;
    rebuildSpawnGrid();
    scheduleFlowField();
  });
  map.on("resize", () => {
    if (flowState.active) rebuildSpawnGrid();
  });

  layerGroup({ id: "flow", label: "Flow", order: 40 });
  particles = layerEntry({
    key: "flow.particles",
    label: "Particles",
    group: "flow",
    show: () => setFlowActive(true),
    hide: () => setFlowActive(false),
  });
}
