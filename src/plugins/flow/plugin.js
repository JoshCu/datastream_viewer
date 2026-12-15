// ====================================================================
// The flow particles plugin's panel: the particles' settings (flowState,
// state.js). The particles themselves are a layer entry, "Particles" in the
// layers menu.
//
// Its service is what the erosion plugin drives: the particles' entry, both
// settings objects (particles.js reads erosionState every frame), the field's
// zoom and rebuild, and committing the erosion.
// ====================================================================
import { colormapColors, colormapGradient } from "../../color/colormaps.js";
import { fillColormapSelect } from "../../ui/colormap.js";
import { flowState, erosionState } from "./state.js";
import {
  onFlowStatus,
  refreshFlowField,
  rebuildFlowField,
  scheduleFlowField,
  clearFlowField,
  fieldZoom,
  setFieldTask,
} from "./field.js";
import {
  startFlowParticles,
  stopFlowParticles,
  resetFlowParticles,
  restartFlowParticles,
  resizeFlowTrail,
  setFlowColormap,
  updateFlowCells,
  rebuildSpawnGrid,
  commitFlowErosion,
} from "./particles.js";
import { applyFlowDebug } from "./debug.js";
import { onBuildingsInTerrain } from "../../dem/buildings.js";

const $ = (id) => document.getElementById(id);

let ctx = null;
let particles = null; // the layer entry

function syncLegend() {
  if (!ctx.root.isConnected) return;
  $("flowLegendGradient").style.background = colormapGradient(colormapColors(flowState.colormap));
  const byArea = flowState.colorBy === "acc";
  $("flowLegendMin").textContent = byArea ? "Hillslope" : "Slow";
  $("flowLegendMax").textContent = byArea ? "Big river" : "Fast";
}

function bindSelect(id, key, apply, parse = String) {
  const select = $(id);
  select.value = String(flowState[key]);
  ctx.on(select, "change", () => {
    flowState[key] = parse(select.value);
    apply?.();
  });
}

function setFlowActive(on) {
  if (on === flowState.active) return;
  flowState.active = on;
  if (on) {
    startFlowParticles().catch((err) => {
      // deck.gl didn't load (offline, CDN blocked): nothing would draw.
      flowState.active = false;
      clearFlowField();
      ctx.status("error", `${err.message}. Hide and show the particles to retry.`);
      particles.set(false);
    });
    refreshFlowField();
  } else {
    stopFlowParticles();
    clearFlowField();
  }
  applyFlowDebug();
}

export default function setup(c) {
  ctx = c;
  setFieldTask(ctx.url("worker/fieldtask.js"));
  ctx.onOff(onFlowStatus(({ kind, text }) => ctx.root.isConnected && ctx.status(kind, text)));

  ctx.slider(flowState, "flowCount", "count", (v) => `${v / 1000}k`, resetFlowParticles);
  ctx.slider(flowState, "flowSpeed", "speed", (v) => v.toFixed(1));
  ctx.slider(flowState, "flowMomentum", "momentum", (v) => v.toFixed(2));
  ctx.slider(flowState, "flowTrail", "trail", (v) => `${v}`, resizeFlowTrail);
  ctx.slider(flowState, "flowWidth", "width", (v) => `${v}px`);
  ctx.slider(flowState, "flowOpacity", "opacity", (v) => v.toFixed(2));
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
  // Buildings went into the terrain or out of it (the Base map entry): the
  // field is routed again, with or without them.
  ctx.onOff(onBuildingsInTerrain(() => refreshFlowField(true)));
  syncLegend();

  ctx.onMap("moveend", () => {
    if (!flowState.active) return;
    rebuildSpawnGrid();
    scheduleFlowField();
  });
  ctx.onMap("resize", () => {
    if (flowState.active) rebuildSpawnGrid();
  });

  particles = ctx.layers.entry({
    id: "particles",
    label: "Particles",
    withPanel: true,
    show: () => setFlowActive(true),
    hide: () => setFlowActive(false),
  });

  return {
    service: {
      particles,
      state: flowState,
      erosionState,
      fieldZoom,
      rebuildField: rebuildFlowField,
      commitErosion: commitFlowErosion,
    },
  };
}
