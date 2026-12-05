// ====================================================================
// The flood plugin's panel, in one of two modes:
//
// - "flat": a flat water surface raised and lowered over the terrain.
//   Everything whose ground is below the water level is tinted by depth (the
//   FLOOD_LAYER color-relief layer on the DEM, at the `dem` slot), so moving
//   the level only rewrites that layer's colour ramp.
// - "nwm": flooding from the loaded run (NWM, or ngen through the NWM
//   crosswalk), per reach and per timestep, by HAND (fim.js, which owns its
//   own layer and status).
//
// The rest of this comment is about the flat mode.
// The level is entered relative to sea level or to a reference point picked
// on the map (its ground elevation).
//
// Each mode is a layer entry ("Water level", "Flood map (run)"), and showing
// one hides the other. Showing the water level turns the 3D terrain on and
// tilts the camera; while either shows, hovering the map shows the ground
// elevation, plus the water depth where it's flooded. The panel's mode picker
// chooses which controls are in view, and switches the map over if one shows.
// Picking the reference point holds the map's clicks (ctx.clicks.capture).
//
// Buildings (floodState.buildings, the panel's "Buildings" box): in either
// mode, water deeper than the ground at a basemap building is drawn against
// it in 3D (buildingwater.js). Here, for the flat level, that's the level
// less the terrain under the building, over the buildings in the loaded
// tiles (re-read once the map settles after a move); the run's flood map
// does its own (fim.js), and also routes its water round them.
// ====================================================================
import { map, state } from "../../state.js";
import { FLOOD_LAYER, FLOOD_DEEP_M, FLOOD_SHALLOW_COLOR, FLOOD_DEEP_COLOR } from "./constants.js";
import { labeledRow } from "../../ui/dom.js";
import { refreshLayerEntries } from "../../map/layers.js";
import { setStatus } from "../../ui/panels.js";
import {
  setupFim,
  setFimActive,
  setFimFrom,
  setFimDepthFrom,
  onFimStatus,
  fimAt,
  refreshFimBuildings,
} from "./fim.js";
import { floodState } from "./state.js";
import { setupBuildingWater, showBuildingWater } from "./buildingwater.js";
import { queryBuildings } from "../../dem/buildings.js";
// maplibregl is a global provided by the CDN <script> in index.html.

const $ = (id) => document.getElementById(id);
const FT_PER_M = 3.28084;
const fmt = (m) => `${m.toFixed(1)} m (${(m * FT_PER_M).toFixed(1)} ft)`;
const signed = (m) => (m < 0 ? m.toFixed(1) : `+${m.toFixed(1)}`);

let active = false; // one of the two entries shows
let ctx = null;
let flatEntry = null; // the layer entries (setup)
let runEntry = null;
let mode = "flat"; // "flat" | "nwm"
let level = null; // water surface, m above sea level; null until first fit
let ref = null; // { lngLat, elev }: the picked reference point
let base = "sea"; // what the level is entered relative to: "sea" | "ref"
let picking = null; // the click capture's release() while picking
let needsFit = false; // refit the slider to the view at the next idle
let marker = null;
let tooltip = null; // the hover readout, over the map

// Ground elevation (m) under a point from the 3D terrain, or null when the
// terrain is off. queryTerrainElevation includes the exaggeration.
function elevationAt(lngLat) {
  const terrain = map.getTerrain();
  if (!terrain) return null;
  const elev = map.queryTerrainElevation(lngLat);
  return elev == null ? null : elev / (terrain.exaggeration || 1);
}

const baseElev = () => (base === "ref" && ref ? ref.elev : 0);

// ---- Water against buildings (flat level) -----------------------------

let flatBuildings = null; // dem/buildings.js entries, each caching its `ground`
let buildingsStale = false; // the view moved: read the buildings again at the next idle
let flatShown = false; // the building water shown is the flat level's

// The flat level against the buildings in the loaded tiles, or nothing
// (only clearing what this mode put up: the run's map has its own).
function applyFlatBuildings() {
  const on = active && mode === "flat" && level != null && floodState.buildings;
  if (!on) {
    if (flatShown) showBuildingWater(null);
    flatShown = false;
    return;
  }
  if (!flatBuildings) flatBuildings = queryBuildings();
  const water = new Float32Array(flatBuildings.length);
  for (let i = 0; i < water.length; i++) {
    const b = flatBuildings[i];
    b.ground ??= elevationAt({ lng: b.lngLat[0], lat: b.lngLat[1] });
    water[i] = b.ground == null ? NaN : level - b.ground;
  }
  flatShown = true;
  showBuildingWater(flatBuildings, water);
}

// ---- The water layer --------------------------------------------------

// Under everything else of ours, so rivers and gages stay on top. Shares
// the hillshade's DEM source. The host re-adds it from this spec after a
// style switch, so what's set on the map is set here too.
const waterSpec = {
  id: FLOOD_LAYER,
  type: "color-relief",
  source: "hillshadeSource",
  layout: { visibility: "none" },
  paint: {
    "color-relief-color": ["interpolate", ["linear"], ["elevation"], 0, "rgba(0, 0, 0, 0)", 1, "rgba(0, 0, 0, 0)"],
  },
};

// Darkest at FLOOD_DEEP_M below the surface, lightest just under it, and
// clear above it (the last two stops are a hair apart so the shore is sharp).
function applyWater() {
  const shown = active && mode === "flat" && level != null;
  applyFlatBuildings();
  waterSpec.layout.visibility = shown ? "visible" : "none";
  if (shown) {
    waterSpec.paint["color-relief-color"] = [
      "interpolate", ["linear"], ["elevation"],
      level - FLOOD_DEEP_M, FLOOD_DEEP_COLOR,
      level - 0.01, FLOOD_SHALLOW_COLOR,
      level, "rgba(0, 0, 0, 0)",
    ];
  }
  if (!map.getLayer(FLOOD_LAYER)) return;
  map.setLayoutProperty(FLOOD_LAYER, "visibility", waterSpec.layout.visibility);
  if (shown) map.setPaintProperty(FLOOD_LAYER, "color-relief-color", waterSpec.paint["color-relief-color"]);
}

function setLevel(m) {
  if (!Number.isFinite(m)) return;
  level = Math.round(m * 10) / 10;
  applyWater();
  syncControls();
}

// ---- Controls ---------------------------------------------------------

function syncControls() {
  if (!ctx.root.isConnected) return; // turned off
  const slider = $("floodLevel");
  const b = baseElev();
  if (level != null) {
    const v = level - b;
    // Keep the value inside the slider's range, whatever was typed.
    if (v < +slider.min) slider.min = Math.floor(v);
    if (v > +slider.max) slider.max = Math.ceil(v);
    slider.value = v;
    if (document.activeElement !== $("floodLevelInput")) $("floodLevelInput").value = v.toFixed(1);
    $("floodLevelValue").textContent =
      base === "ref" && ref ? `${signed(v)} m` : `${v.toFixed(1)} m`;
  }
  $("floodBase").value = base;
  $("floodBase").querySelector('option[value="ref"]').disabled = !ref;
  $("floodPickBtn").classList.toggle("active", !!picking);
  $("floodPickBtn").textContent = picking ? "Click the map…" : "Pick reference";
  $("floodClearRefBtn").disabled = !ref;
  $("floodRefInfo").textContent = ref
    ? `Reference ${ref.lngLat.lat.toFixed(4)}°, ${ref.lngLat.lng.toFixed(4)}° · ground ${fmt(ref.elev)}`
    : "No reference point";
  $("floodSurface").textContent =
    level == null ? "" : `Water surface ${fmt(level)} above sea level`;
}

// Span the slider over the ground elevations in view (sampled on a grid),
// relative to the current base. With the camera tilted, the top of the
// screen is near or past the horizon, so only the lower part is sampled.
function fitSlider() {
  const canvas = map.getCanvas();
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const top = map.getPitch() > 30 ? h * 0.35 : 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 6; j++) {
      const x = ((i + 0.5) / 8) * w;
      const y = top + ((j + 0.5) / 6) * (h - top);
      const elev = elevationAt(map.unproject([x, y]));
      if (elev == null) continue;
      min = Math.min(min, elev);
      max = Math.max(max, elev);
    }
  }
  if (min > max) return;
  if (level == null) setLevel(min + (max - min) * 0.05);
  const b = baseElev();
  const slider = $("floodLevel");
  slider.min = Math.floor(min - b - 2);
  slider.max = Math.ceil(max - b + 2);
  slider.step = max - min > 500 ? 1 : 0.1;
  syncControls();
}

// ---- Reference point --------------------------------------------------

// While picking, the map's left button is the pick's alone, so a click
// doesn't also open a reach, gage or catchment.
function setPicking(on) {
  if (on === !!picking) return;
  if (on) {
    picking = ctx.clicks.capture({
      cursor: "crosshair",
      click: (p) => {
        setPicking(false);
        setReference(p.lngLat);
      },
    });
  } else {
    picking();
    picking = null;
  }
  syncControls();
}

function setReference(lngLat) {
  const elev = elevationAt(lngLat);
  if (elev == null) return;
  ref = { lngLat, elev };
  // Water up to the picked ground, entered relative to it from here on.
  base = "ref";
  setLevel(elev);
  fitSlider();
  showMarker();
}

function showMarker() {
  if (!ref || !active || mode !== "flat") {
    marker?.remove();
    return;
  }
  marker ??= new maplibregl.Marker({ color: "#2b8cdf", scale: 0.6 });
  marker.setLngLat(ref.lngLat).addTo(map);
}

// ---- Hover readout ----------------------------------------------------

function flatRows(elev) {
  const rows = [labeledRow("Elevation", fmt(elev), { prefix: "tooltip" })];
  if (ref) rows.push(labeledRow("vs reference", `${signed(elev - ref.elev)} m`, { prefix: "tooltip" }));
  if (level != null && elev < level) {
    rows.push(labeledRow("Water depth", fmt(level - elev), { prefix: "tooltip", cls: "flood-depth" }));
  }
  return rows;
}

// HAND, the reach the cell drains to, its stage and the depth there.
function nwmRows(elev, at) {
  const row = (label, value, cls) => labeledRow(label, value, { prefix: "tooltip", cls });
  const rows = [];
  if (elev != null) rows.push(row("Elevation", fmt(elev)));
  if (!at) return rows;
  rows.push(row("Drains to", Number.isFinite(at.wb) ? `wb-${at.wb} · COMID ${at.comid}` : `COMID ${at.comid}`));
  rows.push(row("HAND", fmt(at.hand)));
  if (Number.isFinite(at.stage)) {
    rows.push(row("Stage", fmt(at.stage)));
    if (at.depth > 0) rows.push(row("Water depth", fmt(at.depth), "flood-depth"));
  }
  return rows;
}

function onMouseMove(e) {
  const elev = active ? elevationAt(e.lngLat) : null;
  const rows = !active ? [] : mode === "nwm" ? nwmRows(elev, fimAt(e.lngLat)) : elev == null ? [] : flatRows(elev);
  if (!rows.length) {
    tooltip.classList.remove("visible");
    return;
  }
  tooltip.replaceChildren(...rows);
  // Above-right of the cursor, so it doesn't sit on the reach tooltip
  // (below-right).
  tooltip.style.left = `${e.point.x + 15}px`;
  tooltip.style.top = `${e.point.y - 15}px`;
  tooltip.classList.add("visible");
}

function hideTooltip() {
  tooltip?.classList.remove("visible");
}

// ---- Show / hide ------------------------------------------------------

// The water level turns the terrain on (if it was off) and tilts a flat
// camera so the water reads as 3D.
function enter3d() {
  if (!map.getTerrain()) map.setTerrain({ source: "terrainSource", exaggeration: 1 });
  if (map.getPitch() < 30) map.easeTo({ pitch: 60, duration: 800 });
}

// An entry's show / hide (`m` is its mode). Entries only apply once the
// style has loaded, so FLOOD_LAYER exists.
function showMode(m) {
  mode = m;
  active = true;
  (m === "flat" ? runEntry : flatEntry).set(false);
  if (m === "flat") {
    enter3d();
    needsFit = true;
    map.triggerRepaint(); // so an idle follows even if nothing moves
  }
  applyMode();
}

function hideMode(m) {
  if (!active || mode !== m) return;
  active = false;
  setPicking(false);
  hideTooltip();
  applyMode();
}

// Show the controls for the mode, and switch its layer on (the other's off).
function applyMode() {
  if (ctx.root.isConnected) {
    $("floodMode").value = mode;
    $("floodFlat").style.display = mode === "flat" ? "" : "none";
    $("floodNwm").style.display = mode === "nwm" ? "" : "none";
  }
  if (mode !== "flat") setPicking(false);
  setFimActive(active && mode === "nwm");
  applyWater();
  showMarker();
}

export default function setup(c) {
  ctx = c;
  ctx.layers.add(waterSpec, "dem");
  setupBuildingWater(ctx);
  setupFim(ctx);
  const buildings = $("floodBuildings");
  buildings.checked = floodState.buildings;
  ctx.on(buildings, "change", () => {
    floodState.buildings = buildings.checked;
    applyFlatBuildings();
    refreshFimBuildings();
  });
  onFimStatus(({ kind, text }) => {
    if (ctx.root.isConnected) setStatus(kind, text, "fim");
  });
  $("floodMode").addEventListener("change", (e) => {
    const m = e.target.value;
    if (active) {
      (m === "flat" ? flatEntry : runEntry).setByUser(true);
      return;
    }
    mode = m;
    applyMode();
    if (mode === "flat") needsFit = true;
  });
  $("floodStageFrom").addEventListener("change", (e) => setFimFrom(e.target.value));
  $("floodDepthFrom").addEventListener("change", (e) => setFimDepthFrom(e.target.value));
  // The depth choice only applies to an ngen run (an NWM run has no depth).
  ctx.onDataset(({ data }) => {
    $("floodDepthFromRow").style.display = data && !data.reaches && !data.isDiff ? "" : "none";
    refreshLayerEntries(); // the run's flood map needs a run
  });
  $("floodLevel").addEventListener("input", (e) => setLevel(baseElev() + Number(e.target.value)));
  $("floodLevelInput").addEventListener("change", (e) => {
    if (e.target.value !== "") setLevel(baseElev() + Number(e.target.value));
  });
  $("floodBase").addEventListener("change", (e) => {
    base = e.target.value;
    fitSlider();
    syncControls();
  });
  $("floodPickBtn").addEventListener("click", () => setPicking(!picking));
  ctx.on(document, "keydown", (e) => {
    if (e.key === "Escape" && picking) setPicking(false);
  });
  $("floodClearRefBtn").addEventListener("click", () => {
    ref = null;
    base = "sea";
    fitSlider();
    syncControls();
    showMarker();
  });
  $("floodLegendGradient").style.background =
    `linear-gradient(to right, ${FLOOD_SHALLOW_COLOR}, ${FLOOD_DEEP_COLOR})`;
  $("floodLegendMax").textContent = `${FLOOD_DEEP_M}+ m`;

  // The hover readout, beside the map's other tooltips.
  tooltip = document.createElement("div");
  tooltip.className = "tooltip";
  tooltip.id = "floodTooltip";
  document.getElementById("tooltip").after(tooltip);
  ctx.onOff(() => {
    tooltip.remove();
    marker?.remove();
  });

  ctx.onMap("mousemove", onMouseMove);
  ctx.on(map.getCanvas(), "mouseleave", hideTooltip);
  ctx.onMap("moveend", () => {
    if (!active) return;
    needsFit = true;
    buildingsStale = true;
  });
  ctx.onMap("idle", () => {
    if (!active || mode !== "flat") return;
    // The tiles in view have loaded: the buildings in them, once per move
    // (the feature-state it writes brings another idle).
    if (buildingsStale) {
      buildingsStale = false;
      flatBuildings = null;
      applyFlatBuildings();
    }
    if (!needsFit) return;
    needsFit = false;
    fitSlider();
  });

  flatEntry = ctx.layers.entry({
    id: "level",
    label: "Water level",
    show: () => showMode("flat"),
    hide: () => hideMode("flat"),
  });
  runEntry = ctx.layers.entry({
    id: "run",
    label: "Flood map (run)",
    available: () => !!state.data,
    hint: "Load a run first",
    show: () => showMode("nwm"),
    hide: () => hideMode("nwm"),
  });
  syncControls();
}
