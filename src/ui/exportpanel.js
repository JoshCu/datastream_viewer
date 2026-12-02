// ====================================================================
// Export panel: pick an area (drag a box, or take the view), a zoom, and the
// map furniture, then render it to a PNG through map/export.js.
// ====================================================================
import { map, state } from "../state.js";
import { composeExport, exportSize, maxExportSide, renderMapImage } from "../map/export.js";
import { runColors } from "./colormap.js";
import { setStatus } from "./panels.js";

const $ = (id) => document.getElementById(id);
const status = (kind, text) => setStatus(kind, text, "export");

const SOURCE = "export-area";
const FILL = "export-area-fill";
const LINE = "export-area-line";

let bounds = null; // [w, s, e, n]
let drawing = null; // { start: LngLat } while dragging a box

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

function syncArea() {
  if (!map.style?._loaded) return;
  if (!map.getSource(SOURCE)) {
    map.addSource(SOURCE, { type: "geojson", data: areaGeoJSON() });
    map.addLayer({ id: FILL, type: "fill", source: SOURCE, paint: { "fill-color": "#00d4ff", "fill-opacity": 0.08 } });
    map.addLayer({
      id: LINE,
      type: "line",
      source: SOURCE,
      paint: { "line-color": "#00d4ff", "line-width": 2, "line-dasharray": [3, 2] },
    });
  } else {
    map.getSource(SOURCE).setData(areaGeoJSON());
  }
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
}

// ---- Drawing a box -------------------------------------------------------

function startDrawing() {
  map.dragPan.disable();
  map.boxZoom.disable();
  map.getCanvas().style.cursor = "crosshair";
  $("exportDrawBtn").classList.add("active");
  drawing = { start: null };
}

function stopDrawing() {
  map.dragPan.enable();
  map.boxZoom.enable();
  map.getCanvas().style.cursor = "";
  $("exportDrawBtn").classList.remove("active");
  drawing = null;
}

const boxOf = (a, b) => [
  Math.min(a.lng, b.lng),
  Math.min(a.lat, b.lat),
  Math.max(a.lng, b.lng),
  Math.max(a.lat, b.lat),
];

function setupDrawing() {
  map.on("mousedown", (e) => {
    if (!drawing) return;
    e.preventDefault();
    drawing.start = e.lngLat;
  });
  map.on("mousemove", (e) => {
    if (drawing?.start) setBounds(boxOf(drawing.start, e.lngLat));
  });
  map.on("mouseup", (e) => {
    if (!drawing?.start) return;
    const box = boxOf(drawing.start, e.lngLat);
    stopDrawing();
    if (box[2] - box[0] > 0 && box[3] - box[1] > 0) setBounds(box);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && drawing) stopDrawing();
  });
}

// ---- Render ----------------------------------------------------------------

function legendSpec() {
  if (!state.data) return null;
  return {
    title: $("legendTitle")?.textContent ?? "",
    min: $("legendMin")?.textContent ?? "",
    max: $("legendMax")?.textContent ?? "",
    colors: runColors(),
  };
}

async function render() {
  if (!bounds) return;
  const zoom = Number($("exportZoom").value);
  const opts = {
    title: $("exportTitle").value.trim(),
    frame: $("exportFrame").checked,
    grid: $("exportGrid").checked,
    north: $("exportNorth").checked,
    scale: $("exportScale").checked,
    legend: $("exportLegend").checked ? legendSpec() : null,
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

export function setupExportPanel() {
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
  map.on("style.load", syncArea);
  setupDrawing();
  syncReadout();
}
