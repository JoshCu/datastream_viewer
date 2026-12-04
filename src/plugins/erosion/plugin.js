// ====================================================================
// The particle erosion plugin's panel: the flow particles' interaction and
// erosion settings (the flow plugin's erosionState), the terrain brushes and
// the terrain reset. Erosion runs while its checkbox is on and the particles
// show (turning it on shows them); it shares the Flow Particles panel's
// speed and momentum sliders (ctx.slider keeps bound sliders in step).
// Everything flow-side goes through the flow plugin's service.
// ====================================================================
import { onTerrainChange, terrainEdits, resetTerrain } from "../../dem/terrain.js";
import { setBrushTool, setupBrush, syncBrush, teardownBrush } from "./brush.js";

const $ = (id) => document.getElementById(id);

let ctx = null;
let flow = null; // the flow plugin's service

function showEdits() {
  if (!ctx.root.isConnected) return;
  const { tiles } = terrainEdits();
  ctx.status(
    tiles ? "loaded" : "idle",
    tiles ? `Terrain edited (${tiles} DEM tile${tiles === 1 ? "" : "s"})` : "Terrain unedited",
  );
}

function selectTool(tool) {
  setBrushTool(tool);
  for (const b of $("eroTools").querySelectorAll(".var-btn")) {
    b.classList.toggle("active", b.dataset.tool === tool);
  }
}

function setErosionActive(on) {
  const state = flow.erosionState;
  // The particles are what erode.
  if (on) flow.particles.set(true);
  $("eroActive").checked = on;
  if (on === state.active) return;
  state.active = on;
  if (on) syncBrush();
  else {
    flow.commitErosion();
    selectTool("none");
  }
}

export default function setup(c) {
  ctx = c;
  flow = ctx.use("flow");
  const { state: flowState, erosionState } = flow;
  setupBrush(ctx, flow);
  ctx.slider(flowState, "eroSpeed", "speed", (v) => v.toFixed(1));
  ctx.slider(flowState, "eroMomentum", "momentum", (v) => v.toFixed(2));
  ctx.slider(erosionState, "eroRange", "range", (v) => `${v}px`);
  ctx.slider(erosionState, "eroTransfer", "transfer", (v) => v.toFixed(2));
  ctx.slider(erosionState, "eroRate", "rate", (v) => `${v.toFixed(3)} m`);
  ctx.slider(erosionState, "eroHardness", "hardness", (v) => v.toFixed(1));
  ctx.slider(erosionState, "eroDeposit", "deposit", (v) => `${v.toFixed(4)} m`);
  ctx.slider(erosionState, "eroInterval", "interval", (v) => `${v.toFixed(1)} s`);
  ctx.slider(erosionState, "eroSize", "size", (v) => `${v}px`);
  ctx.slider(erosionState, "eroStrength", "strength", (v) => `${v} m/s`);
  for (const b of $("eroTools").querySelectorAll(".var-btn")) {
    ctx.on(b, "click", () => selectTool(b.dataset.tool));
  }
  ctx.on($("eroResetBtn"), "click", () => {
    resetTerrain();
    flow.rebuildField();
  });
  ctx.onOff(onTerrainChange(showEdits));
  showEdits();

  ctx.on($("eroActive"), "change", (e) => setErosionActive(e.target.checked));

  // Turned off: erosion stops (what it has eroded is kept, as the terrain
  // edits are the core's) and the brush gives the map its drags back.
  ctx.onOff(() => {
    if (erosionState.active) {
      erosionState.active = false;
      flow.commitErosion();
    }
    teardownBrush();
  });
}
