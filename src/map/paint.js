// ====================================================================
// Map painting: results paint expression + per-reach feature-state
// ====================================================================
import { state, map } from "../state.js";
import { REACH_SETS, reachSetOf } from "../config.js";
import {
  resultColorExpression,
  resultWidthExpression,
} from "../color/expressions.js";
import { valueAt } from "../data/access.js";
import { refreshTooltip } from "./interactions.js";
import { createStatePainter } from "./statepainter.js";
import { flowpathPaint, setFlowpathPaint } from "./flowpathstyle.js";
import { runColors } from "../ui/colormap.js";
import { gridBounds, setGridVisible } from "./grid.js";
import { colorDataset, clearView } from "./viewrange.js";

// Feature-state for only the reaches on screen (see map/statepainter.js).
// Feature-state persists once set, so panning to a new area (or a tile
// streaming in) just paints the reaches not yet done for this timestep; a
// variable or timestep change forces a full repaint of the on-screen set.
//
// One painter per reach network (config.REACH_SETS); only the active run's
// network has anything to paint, so the other's lookup is null.
const painters = Object.fromEntries(
  Object.values(REACH_SETS).map((set) => [
    set.key,
    createStatePainter({
      layer: set.layer,
      feature: set.feature,
      lookup: () => {
        if (!state.data || reachSetOf(state.data) !== set) return null;
        const variable = state.variable;
        const t = state.timeIndex;
        return {
          index: state.data.index,
          key: variable + ":" + t,
          value: (row) => valueAt(variable, row, t),
        };
      },
      // Called across the paint ↔ interactions cycle, so only ever inside a function.
      after: () => refreshTooltip(),
    }),
  ]),
);

const activePainter = () => painters[reachSetOf(state.data).key];

export const updateFeatureStates = () => activePainter().update();
export const scheduleFeatureStateUpdate = () => activePainter().schedule();

// The source a run's reaches are drawn from, for the sourcedata handler.
export function activeReachSource() {
  return state.data ? reachSetOf(state.data).feature.source : null;
}

// Called from the sourcedata handler when a tile of the active run's
// network finishes loading.
export const scheduleTilePaint = (tileID) => activePainter().tileLoaded(tileID);

// The camera moved: requery the on-screen reaches once it settles.
export function invalidateResultsView() {
  const painter = activePainter();
  painter.markViewDirty();
  painter.schedule();
}

// Pre-run paint of each line layer, saved the first time a run restyles it.
const originalPaint = {};

// The run's timeline eye: whether its colouring is on the network. Hidden,
// the lines keep their own paint (the network's layer entry hides the lines
// themselves). Each run starts shown.
let runShown = true;
export const runColouringShown = () => runShown;

export function setRunColouring(on) {
  runShown = on;
  if (!state.data) return;
  const set = reachSetOf(state.data);
  if (set.fill) {
    setGridVisible(on);
    if (on) invalidateResultsView();
  } else if (on) {
    applyResultsPaint();
  } else {
    restorePaint(set.layer);
  }
}

function restorePaint(layer) {
  const paint = originalPaint[layer];
  if (!paint || !map.getLayer(layer)) return;
  setFlowpathPaint("line-color", paint["line-color"], layer);
  setFlowpathPaint("line-width", paint["line-width"], layer);
}

// Set once per variable; timestep changes only touch feature-state.
export function applyResultsPaint() {
  if (!state.data) return;
  const set = reachSetOf(state.data);
  const { layer } = set;
  if (!map.getLayer(layer)) return;
  const data = colorDataset();
  const color = resultColorExpression(data, state.variable, state.scale, runColors());
  // A gridded run's cells (map/grid.js) are a fill made for the run: no
  // width, and nothing to restore.
  if (set.fill) {
    map.setPaintProperty(layer, "fill-color", color);
    return;
  }

  originalPaint[layer] ??= {
    "line-color": flowpathPaint("line-color", layer),
    "line-width": flowpathPaint("line-width", layer),
  };
  if (!runShown) return;

  setFlowpathPaint("line-color", color, layer);
  setFlowpathPaint("line-width", resultWidthExpression(data, state.variable), layer);
}

// Restore every line layer to its pre-data appearance and drop every
// painting cache, so a later load starts from a clean slate instead of
// skipping ids this run already thinks it painted.
export function clearResultsPaint() {
  for (const set of Object.values(REACH_SETS)) {
    if (set.fill) {
      if (map.getSource(set.feature.source)) map.removeFeatureState(set.feature);
      continue;
    }
    if (!originalPaint[set.layer]) continue;
    restorePaint(set.layer);
    delete originalPaint[set.layer];
    if (!map.getLayer(set.layer)) continue;
    // Drop the run's values, so reaches the next run doesn't have aren't
    // left showing this one's. (Also clears hover; the next mousemove sets it.)
    map.removeFeatureState(set.feature);
  }
  for (const painter of Object.values(painters)) painter.reset();
  clearView();
  zoomQueued = false;
}

// Reaction to the active run changing: repaint for the new data, or restore
// the pre-data appearance when it was cleared. Registered in map/init.js.
export function syncPaintToDataset({ data, fitView }) {
  // Always from a clean slate: the previous run may have been on the other
  // network, whose layer must go back to its own paint.
  clearResultsPaint();
  runShown = true;
  if (!data) return;
  applyResultsPaint();
  // Force a full-viewport requery for the first paint: the run may already be
  // in view, so we can't rely on zoomToLoadedData moving the camera.
  invalidateResultsView();
  if (fitView) zoomToLoadedData();
}

// Best-effort fit to the loaded reaches once tiles settle.
let zoomQueued = false;
export function zoomToLoadedData() {
  if (zoomQueued || !state.data) return;
  zoomQueued = true;
  map.once("idle", () => {
    zoomQueued = false;
    if (state.data) fitToData(state.data);
  });
}

// Zoom level to back out to before fitting: wide enough that the flowpath
// tiles in view cover any run's extent (the initial map view is zoom 4).
const FIT_OVERVIEW_ZOOM = 4;

// The sidebar overlays the left of the map, so fitBounds has to bias the
// camera right by half of whatever the sidebar currently covers. Measured
// rather than hardcoded: the width lives in CSS (--sidebar-w) and the sidebar
// can be hidden entirely.
export function sidebarFitOffset() {
  const sidebar = document.querySelector(".sidebar");
  const width = sidebar && sidebar.classList.contains("hide")
    ? 0
    : (sidebar?.getBoundingClientRect().width ?? 0);
  return [width / 2, 0];
}

// Move the camera to frame every flowpath that `data` covers. Only tiles
// already fetched can be inspected, so when zoomed in past the overview
// level we first jump out to it, wait for those tiles to land, and then
// measure — otherwise a close-up view would only ever fit to the handful of
// reaches it happens to have loaded.
export function fitToData(data) {
  // A grid's extent is known without tiles.
  if (data.grid) {
    fitToLoadedTiles(data);
    return;
  }
  if (map.getZoom() > FIT_OVERVIEW_ZOOM) {
    map.jumpTo({ zoom: FIT_OVERVIEW_ZOOM });
    map.once("idle", () => fitToLoadedTiles(data));
  } else {
    fitToLoadedTiles(data);
  }
}

function fitToLoadedTiles(data) {
  if (data.grid) {
    const box = gridBounds(data);
    if (box) map.fitBounds(box, { padding: 60, maxZoom: 10, offset: sidebarFitOffset() });
    return;
  }
  const { source, sourceLayer } = reachSetOf(data).feature;
  const features = map.querySourceFeatures(source, { sourceLayer });
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  let found = false;
  for (const feature of features) {
    if (!data.index.has(feature.id)) continue;
    const coords = feature.geometry.coordinates;
    const lines =
      feature.geometry.type === "MultiLineString" ? coords : [coords];
    for (const line of lines) {
      for (const [x, y] of line) {
        found = true;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (found)
    map.fitBounds(
      [
        [minX, minY],
        [maxX, maxY],
      ],
      { padding: 60, maxZoom: 10, offset: sidebarFitOffset() },
    );
}
