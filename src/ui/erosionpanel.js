// ====================================================================
// Particle erosion panel: the flow particles' interaction and erosion
// settings (erosionState, state.js), the terrain brushes and the terrain
// reset. Erosion runs while its checkbox is on and the particles show
// (turning it on shows them); it shares the Flow Particles panel's speed and
// momentum sliders.
// ====================================================================
import { flowState, erosionState } from "../state.js";
import { flowParticles } from "./flowpanel.js";
import { setStatus } from "./panels.js";
import { bindSlider } from "./sliders.js";
import { setBrushTool, setupFlowBrush } from "../flow/brush.js";
import { onTerrainChange, terrainEdits, resetTerrain, setupTerrainEdits } from "../dem/terrain.js";
import { rebuildFlowField } from "../flow/field.js";
import { commitFlowErosion } from "../flow/particles.js";

const $ = (id) => document.getElementById(id);

function showEdits() {
  const { tiles } = terrainEdits();
  setStatus(
    tiles ? "loaded" : "idle",
    tiles ? `Terrain edited (${tiles} DEM tile${tiles === 1 ? "" : "s"})` : "Terrain unedited",
    "erosion",
  );
}

function selectTool(tool) {
  setBrushTool(tool);
  for (const b of $("eroTools").querySelectorAll(".var-btn")) {
    b.classList.toggle("active", b.dataset.tool === tool);
  }
}

function setErosionActive(on) {
  // The particles are what erode.
  if (on) flowParticles().set(true);
  $("eroActive").checked = on;
  if (on === erosionState.active) return;
  erosionState.active = on;
  if (!on) {
    commitFlowErosion();
    selectTool("none");
  }
}

export function setupErosionPanel() {
  setupTerrainEdits();
  setupFlowBrush();
  bindSlider(flowState, "eroSpeed", "speed", (v) => v.toFixed(1));
  bindSlider(flowState, "eroMomentum", "momentum", (v) => v.toFixed(2));
  bindSlider(erosionState, "eroRange", "range", (v) => `${v}px`);
  bindSlider(erosionState, "eroTransfer", "transfer", (v) => v.toFixed(2));
  bindSlider(erosionState, "eroRate", "rate", (v) => `${v.toFixed(3)} m`);
  bindSlider(erosionState, "eroHardness", "hardness", (v) => v.toFixed(1));
  bindSlider(erosionState, "eroDeposit", "deposit", (v) => `${v.toFixed(4)} m`);
  bindSlider(erosionState, "eroInterval", "interval", (v) => `${v.toFixed(1)} s`);
  bindSlider(erosionState, "eroSize", "size", (v) => `${v}px`);
  bindSlider(erosionState, "eroStrength", "strength", (v) => `${v} m/s`);
  for (const b of $("eroTools").querySelectorAll(".var-btn")) {
    b.addEventListener("click", () => selectTool(b.dataset.tool));
  }
  $("eroResetBtn").addEventListener("click", () => {
    resetTerrain();
    rebuildFlowField();
  });
  onTerrainChange(showEdits);
  showEdits();

  $("eroActive").addEventListener("change", (e) => setErosionActive(e.target.checked));
}
