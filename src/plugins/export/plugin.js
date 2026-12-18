// ====================================================================
// The export plugin: pick an area (drag a box, or take the view), a zoom,
// and the map furniture, then render it to a PNG through export.js. The
// legends are every visible one on the map (ui/legends.js). The box is
// drawn through a pointer capture, so the drag doesn't pan the map or click
// what's under it.
// ====================================================================
import { CORNERS, composeExport, exportSize, maxExportSide, renderMapImage } from "./export.js";
import { FRAMES, frameByKey, frameGrid, stepLabel } from "./exportgrid.js";
import { visibleLegends } from "../../ui/legends.js";

let ctx;
let map;
const $ = (id) => ctx.$(id);
const status = (kind, text) => ctx.status(kind, text);

const SOURCE = "export-area";
const FILL = "export-area-fill";
const LINE = "export-area-line";

const CORNER_LABELS = { tl: "Top left", tr: "Top right", bl: "Bottom left", br: "Bottom right" };

// Furniture choices kept between visits (never in a link): ctx.storage's
// "options", which used to be localStorage's "exportOptions".
const LEGACY_OPTIONS_KEY = "exportOptions";
const SAVED_IDS = ["exportCrs", "exportGridStep", "exportNorthPos", "exportScalePos", "exportLegendPos", "exportShadow"];

let bounds = null; // [w, s, e, n]
let drawing = null; // { start: LngLat, release } while drawing a box
let sourceSpec = null; // the area source as given to ctx.layers (re-added from it)

function areaGeoJSON() {
  const features = [];
  if (bounds) {
    const [w, s, e, n] = bounds;
    features.push({
      type: "Feature",
      properties: {},
      geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
    });
  }
  return { type: "FeatureCollection", features };
}

// The box on the map. The host re-adds the source from its spec after a
// style change, so the spec keeps the current box.
function addArea() {
  sourceSpec = { type: "geojson", data: areaGeoJSON() };
  ctx.layers.addSource(SOURCE, sourceSpec);
  ctx.layers.add({ id: FILL, type: "fill", source: SOURCE, paint: { "fill-color": "#00d4ff", "fill-opacity": 0.08 } }, "top");
  ctx.layers.add(
    {
      id: LINE,
      type: "line",
      source: SOURCE,
      paint: { "line-color": "#00d4ff", "line-width": 2, "line-dasharray": [3, 2] },
    },
    "top",
  );
}

function syncArea() {
  sourceSpec.data = areaGeoJSON();
  map.getSource(SOURCE)?.setData(sourceSpec.data);
}

function setAreaVisible(on) {
  for (const id of [FILL, LINE]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  }
}

function setBounds(b) {
  bounds = b;
  syncArea();
  syncReadout();
}

const fmt = (v) => v.toFixed(3);

function syncReadout() {
  const render = $("exportRenderBtn");
  if (!bounds) {
    $("exportArea").textContent = "No area yet";
    $("exportSize").textContent = "";
    render.disabled = true;
    return;
  }
  const [w, s, e, n] = bounds;
  $("exportArea").textContent = `${fmt(s)}, ${fmt(w)} → ${fmt(n)}, ${fmt(e)}`;
  const zoom = Number($("exportZoom").value);
  const { width, height } = exportSize(bounds, zoom);
  const max = maxExportSide();
  const tooBig = width > max || height > max;
  const tooSmall = width < 16 || height < 16;
  $("exportSize").textContent =
    `${width.toLocaleString()} × ${height.toLocaleString()} px` +
    (tooBig ? ` · over this browser's ${max.toLocaleString()} px limit: lower the zoom` : "") +
    (tooSmall ? " · too small: raise the zoom" : "");
  $("exportSize").classList.toggle("export-warn", tooBig || tooSmall);
  render.disabled = tooBig || tooSmall;
  syncGridInfo();
}

// ---- Coordinate frame and grid step ----------------------------------------

function fillStepOptions() {
  const frame = frameByKey($("exportCrs").value);
  const select = $("exportGridStep");
  const keep = select.value;
  select.replaceChildren(
    new Option("Auto", ""),
    ...frame.steps.map((s) => new Option(stepLabel(frame, s), String(s))),
  );
  select.value = [...select.options].some((o) => o.value === keep) ? keep : "";
}

const gridStepValue = () => Number($("exportGridStep").value) || null;

// What the grid will actually be for this area: the auto step, a too-fine
// step's fallback, and UTM's zone.
function syncGridInfo() {
  const info = $("exportGridInfo");
  if (!bounds || !($("exportFrame").checked || $("exportGrid").checked)) {
    info.textContent = "";
    return;
  }
  const { width, height } = exportSize(bounds, Number($("exportZoom").value));
  const asked = gridStepValue();
  const g = frameGrid($("exportCrs").value, asked, bounds, Math.max(1, width), Math.max(1, height), () => [0, 0]);
  const frame = frameByKey($("exportCrs").value);
  info.textContent =
    `${g.name} · every ${stepLabel(frame, g.step)}` +
    (asked && g.auto ? " (the chosen step is too fine for this area)" : g.auto ? " (auto)" : "");
  info.classList.toggle("export-warn", Boolean(asked && g.auto));
}

function saveOptions() {
  const out = {};
  for (const id of SAVED_IDS) {
    const el = $(id);
    out[id] = el.type === "checkbox" ? el.checked : el.value;
  }
  ctx.storage.set("options", out);
}

function savedOptions() {
  let saved = ctx.storage.get("options");
  if (saved) return saved;
  try {
    saved = JSON.parse(localStorage.getItem(LEGACY_OPTIONS_KEY));
    localStorage.removeItem(LEGACY_OPTIONS_KEY);
  } catch {
    // Unreadable: defaults.
  }
  if (saved) ctx.storage.set("options", saved);
  return saved ?? {};
}

function setupOptions() {
  $("exportCrs").replaceChildren(...FRAMES.map((f) => new Option(f.label, f.key)));
  for (const el of document.querySelectorAll("#exportPanel .export-corner")) {
    el.replaceChildren(...CORNERS.map((c) => new Option(CORNER_LABELS[c], c)));
    el.value = el.dataset.default;
  }
  const saved = savedOptions();
  if (saved.exportCrs) $("exportCrs").value = saved.exportCrs;
  if (!$("exportCrs").value) $("exportCrs").value = FRAMES[0].key;
  fillStepOptions();
  for (const id of SAVED_IDS) {
    const el = $(id);
    if (!(id in saved) || id === "exportCrs") continue;
    if (el.type === "checkbox") el.checked = Boolean(saved[id]);
    else if ([...el.options].some((o) => o.value === saved[id])) el.value = saved[id];
  }
  $("exportCrs").addEventListener("change", () => {
    fillStepOptions();
    saveOptions();
    syncGridInfo();
  });
  for (const id of SAVED_IDS.slice(1)) $(id).addEventListener("change", () => {
    saveOptions();
    syncGridInfo();
  });
  for (const id of ["exportFrame", "exportGrid"]) $(id).addEventListener("change", syncGridInfo);
}

// ---- Drawing a box -------------------------------------------------------

const boxOf = (a, b) => [
  Math.min(a.lng, b.lng),
  Math.min(a.lat, b.lat),
  Math.max(a.lng, b.lng),
  Math.max(a.lat, b.lat),
];

// Drag a box: the capture keeps the drag from panning the map.
function startDrawing() {
  $("exportDrawBtn").classList.add("active");
  drawing = { start: null };
  drawing.release = ctx.clicks.capture({
    cursor: "crosshair",
    down: (p) => {
      drawing.start = p.lngLat;
    },
    move: (p, dragging) => {
      if (dragging && drawing?.start) setBounds(boxOf(drawing.start, p.lngLat));
    },
    up: (p) => {
      if (!drawing?.start) return;
      const box = boxOf(drawing.start, p.lngLat);
      stopDrawing();
      if (box[2] - box[0] > 0 && box[3] - box[1] > 0) setBounds(box);
    },
  });
}

function stopDrawing() {
  drawing?.release();
  $("exportDrawBtn").classList.remove("active");
  drawing = null;
}

// ---- Render ----------------------------------------------------------------

// Every legend on the map now (ui/legends.js), as plain values.
function legendSpecs() {
  return visibleLegends().map(({ title, min, max, colors, stepped }) => ({
    title,
    min: String(min),
    max: String(max),
    colors,
    stepped: !!stepped,
  }));
}

async function render() {
  if (!bounds) return;
  const zoom = Number($("exportZoom").value);
  const opts = {
    title: $("exportTitle").value.trim(),
    frame: $("exportFrame").checked,
    grid: $("exportGrid").checked,
    crs: $("exportCrs").value,
    gridStep: gridStepValue(),
    north: $("exportNorth").checked,
    scale: $("exportScale").checked,
    legends: $("exportLegend").checked ? legendSpecs() : [],
    northPos: $("exportNorthPos").value,
    scalePos: $("exportScalePos").value,
    legendPos: $("exportLegendPos").value,
    shadow: $("exportShadow").checked,
  };
  const overlay = $("exportOverlay");
  const button = $("exportRenderBtn");
  button.disabled = true;
  overlay.classList.add("visible");
  status("loading", "Rendering…");
  setAreaVisible(false);
  try {
    const image = await renderMapImage(bounds, zoom);
    const out = composeExport(image, bounds, zoom, opts);
    const blob = await new Promise((resolve) => out.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("The browser couldn't encode the image");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `datastream-map-z${zoom}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    status("success", `Saved ${out.width} × ${out.height} px (${(blob.size / 1e6).toFixed(1)} MB)`);
  } catch (err) {
    console.error("Export error:", err);
    status("error", err.message);
  } finally {
    setAreaVisible(true);
    overlay.classList.remove("visible");
    syncReadout();
  }
}

// The map's own zoom, live, beside the export's.
function syncMapZoom() {
  $("exportMapZoom").textContent = `map z${map.getZoom().toFixed(1)}`;
}

export default function setup(c) {
  ctx = c;
  map = ctx.map;
  // Covers the page while the map is resized to the export's size.
  const overlay = document.createElement("div");
  overlay.className = "export-overlay";
  overlay.id = "exportOverlay";
  overlay.innerHTML = "<div>Rendering export…</div>";
  document.body.append(overlay);

  addArea();
  setupOptions();
  ctx.onMap("zoom", syncMapZoom);
  syncMapZoom();
  $("exportMapZoom").addEventListener("click", () => {
    $("exportZoom").value = Math.round(map.getZoom() * 2) / 2;
    syncReadout();
  });
  $("exportDrawBtn").addEventListener("click", () => (drawing ? stopDrawing() : startDrawing()));
  $("exportViewBtn").addEventListener("click", () => {
    const b = map.getBounds();
    setBounds([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
    $("exportZoom").value = Math.round(map.getZoom());
    syncReadout();
  });
  $("exportClearBtn").addEventListener("click", () => setBounds(null));
  $("exportZoom").addEventListener("input", syncReadout);
  $("exportRenderBtn").addEventListener("click", render);
  $("exportZoom").value = Math.round(map.getZoom());
  ctx.on(document, "keydown", (e) => {
    if (e.key === "Escape" && drawing) stopDrawing();
  });
  syncReadout();
}
