// ====================================================================
// Annotate panel: the tool bar, the style of the selected mark (or of the
// next one drawn), undo/redo, and GeoJSON import/export.
//
// Style edits go to the selected mark and also become the style for new
// marks, so the last colour used carries on. The label is the exception: it's
// only ever the selected mark's. The new-mark style is kept in localStorage.
// Map work is in src/annotate/; this owns the DOM only.
// ====================================================================
import { ICONS, iconPreview } from "../annotate/icons.js";
import { annotVisible, setAnnotVisible, setupAnnotLayers } from "../annotate/layers.js";
import { setupAnnotHandles, refreshAnnotHandles } from "../annotate/handles.js";
import {
  ANNOT_DEFAULTS,
  KINDS,
  UNIT_METRES,
  annotLat,
  annotations,
  annotsGeoJSON,
  canRedo,
  canUndo,
  circleOf,
  circleRing,
  clearAnnots,
  endEdit,
  fmtArea,
  fmtLength,
  importAnnots,
  loadSavedAnnotations,
  measure,
  migrateStyle,
  onAnnotChange,
  pxToSize,
  rectSize,
  redo,
  removeAnnot,
  resizeRect,
  roundSize,
  selectedAnnot,
  sizeToPx,
  undo,
  updateAnnot,
} from "../annotate/store.js";
import { annotTool, cancelDrawing, onEditRequest, onPlaced, onToolChange, setAnnotTool, setupAnnotTools } from "../annotate/tools.js";
import { setStatus } from "./panels.js";
import { layerEntry, layerGroup } from "../map/layers.js";
import { map } from "../state.js";

let annotEntry = null; // the annotations' layer entry (setupAnnotatePanel)

const $ = (id) => document.getElementById(id);
const status = (kind, text) => setStatus(kind, text, "annot");

const STYLE_KEY = "annotStyle";
const DIM_UNIT_KEY = "annotDimUnit";
// The sizes a mark's `unit` applies to.
const SIZE_PROPS = ["width", "iconSize", "textSize"];
const SWATCHES = ["#e11d48", "#f97316", "#facc15", "#22c55e", "#0ea5e9", "#2563eb", "#a855f7", "#111827", "#ffffff"];

const svg = (d) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

const TOOLS = [
  { key: "select", label: "Select / move", icon: svg('<path d="M5 3l6.5 17 2.4-7.1L21 10.5z" />'),
    hint: "Click a mark to select it; drag it to move it, or its handles to resize it. Double-click a label to edit it." },
  { key: "marker", label: "Marker", icon: svg('<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" />'),
    hint: "Click to place a marker, then type its label." },
  { key: "text", label: "Text box", icon: svg('<path d="M5 7V5h14v2M12 5v14M9 19h6" />'),
    hint: "Click to place a text box, then type in the label box." },
  { key: "freehand", label: "Freehand", icon: svg('<path d="M3 17c2.5-5 5-8.5 7-6s.5 6 3.5 4.5S17 7 21 6" />'),
    hint: "Drag to draw." },
  { key: "line", label: "Line", icon: svg('<path d="M5 19L19 5" /><circle cx="5" cy="19" r="1.5" /><circle cx="19" cy="5" r="1.5" />'),
    hint: "Drag for a straight line, or click points and double-click (or Enter) to finish." },
  { key: "arrow", label: "Arrow", icon: svg('<path d="M5 19L19 5M10 5h9v9" />'),
    hint: "Drag from tail to tip, or click points and double-click (or Enter) to finish." },
  { key: "rect", label: "Rectangle", icon: svg('<rect x="4" y="6" width="16" height="12" rx="1" />'),
    hint: "Drag from corner to corner." },
  { key: "circle", label: "Circle", icon: svg('<circle cx="12" cy="12" r="8" />'),
    hint: "Drag from the centre out." },
  { key: "polygon", label: "Polygon", icon: svg('<path d="M12 3l8 6-3 11H7L4 9z" />'),
    hint: "Click the corners, double-click (or Enter) to close. Backspace drops the last one." },
];

// ---- The style for new marks --------------------------------------------------

function loadStyle() {
  try {
    const saved = JSON.parse(localStorage.getItem(STYLE_KEY)) ?? {};
    const out = { ...ANNOT_DEFAULTS };
    for (const k of Object.keys(out)) if (typeof saved[k] === typeof out[k]) out[k] = saved[k];
    migrateStyle(saved, out);
    out.label = "";
    return out;
  } catch {
    return { ...ANNOT_DEFAULTS };
  }
}

const newStyle = loadStyle();

function saveStyle() {
  try {
    localStorage.setItem(STYLE_KEY, JSON.stringify({ ...newStyle, label: undefined }));
  } catch {
    // Blocked storage: it still applies this visit.
  }
}

const styleFor = (kind) => ({ ...newStyle, label: kind === "text" ? "Text" : "" });

// ---- Applying an edit ---------------------------------------------------------

// What the style controls are showing: the selected mark, else the tool's kind.
function context() {
  const f = selectedAnnot();
  if (f) return { kind: f.properties.kind, props: f.properties, selected: f };
  const t = annotTool();
  if (KINDS[t]) return { kind: t, props: styleFor(t), selected: null };
  return null;
}

function apply(prop, value, opts) {
  applyProps({ [prop]: value }, opts);
}

// `coalesce`: a name for a run of edits that make one undo step (true = the prop).
function applyProps(props, { coalesce = false } = {}) {
  const style = { ...props };
  delete style.label;
  if (Object.keys(style).length) {
    Object.assign(newStyle, style);
    saveStyle();
  }
  const f = selectedAnnot();
  const key = coalesce === true ? Object.keys(props).join(",") : coalesce || null;
  if (f) updateAnnot(f.properties.aid, props, { coalesce: key });
  else render();
}

// A new size unit, with the sizes converted so the mark looks the same at
// the current zoom.
function setUnit(unit) {
  const ctx = context();
  if (!ctx) return;
  const { props, selected } = ctx;
  const lat = selected ? annotLat(selected) : map.getCenter().lat;
  const zoom = map.getZoom();
  const out = { unit };
  for (const k of SIZE_PROPS) {
    const px = sizeToPx(props[k], props.unit, lat, zoom);
    out[k] = unit === "px" ? Math.max(1, Math.round(px * 2) / 2) : roundSize(pxToSize(px, unit, lat, zoom));
  }
  applyProps(out);
}

// ---- Dimensions of a selected circle or rectangle ---------------------------------

const dimUnit = () => (UNIT_METRES[localStorage.getItem(DIM_UNIT_KEY)] ? localStorage.getItem(DIM_UNIT_KEY) : "km");

function setDim() {
  const f = selectedAnnot();
  if (!f) return;
  const k = UNIT_METRES[dimUnit()];
  const a = Number($("annotDimA").value) * k;
  const b = Number($("annotDimB").value) * k;
  const { aid, kind } = f.properties;
  if (kind === "circle" && a > 0) {
    updateAnnot(aid, {}, { coalesce: "dims", geometry: { type: "Polygon", coordinates: [circleRing(circleOf(f).center, a)] } });
  } else if (kind === "rect" && a > 0 && b > 0) {
    updateAnnot(aid, {}, { coalesce: "dims", geometry: resizeRect(f, a, b) });
  }
}

function renderDims(f) {
  const row = $("annotDims");
  const kind = f?.properties.kind;
  if (kind !== "circle" && kind !== "rect") {
    row.hidden = true;
    return;
  }
  const u = dimUnit();
  const k = UNIT_METRES[u];
  $("annotDimUnit").value = u;
  const circle = kind === "circle";
  $("annotDimsLabel").textContent = circle ? "Radius" : "Width × height";
  $("annotDimX").hidden = $("annotDimB").hidden = circle;
  const [a, b] = circle ? [circleOf(f).radius, 0] : Object.values(rectSize(f));
  for (const [id, v] of [["annotDimA", a], ["annotDimB", b]]) {
    if (document.activeElement !== $(id)) $(id).value = roundSize(v / k);
  }
}

// ---- Rendering ----------------------------------------------------------------

function buildTools() {
  $("annotTools").replaceChildren(
    ...TOOLS.map((t) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "annot-tool";
      b.dataset.tool = t.key;
      b.title = t.label;
      b.setAttribute("aria-label", t.label);
      b.innerHTML = t.icon;
      b.addEventListener("click", () => setAnnotTool(annotTool() === t.key ? null : t.key));
      return b;
    }),
  );
}

function buildSwatches() {
  const wrap = $("annotSwatches");
  const buttons = SWATCHES.map((c) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "annot-swatch";
    b.style.background = c;
    b.dataset.color = c;
    b.title = c;
    b.addEventListener("click", () => apply("color", c));
    return b;
  });
  const custom = document.createElement("input");
  custom.type = "color";
  custom.id = "annotColor";
  custom.className = "annot-swatch annot-swatch-custom";
  custom.title = "Any colour";
  custom.addEventListener("input", () => apply("color", custom.value, { coalesce: true }));
  custom.addEventListener("change", endEdit);
  wrap.replaceChildren(...buttons, custom);
}

let iconColor = null;
function buildIcons(color) {
  if (color === iconColor) return;
  iconColor = color;
  $("annotIcons").replaceChildren(
    ...ICONS.map((icon) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "annot-icon";
      b.dataset.icon = icon.key;
      b.title = icon.label;
      const img = document.createElement("img");
      img.src = iconPreview(icon.key, color);
      img.alt = icon.label;
      b.append(img);
      b.addEventListener("click", () => apply("icon", icon.key));
      return b;
    }),
  );
}

// A size: a slider (pixels only) and a typed value, in the mark's unit.
function bindSize(id, prop) {
  const range = $(id);
  const num = $(`${id}Num`);
  range.addEventListener("input", () => {
    num.value = range.value;
    apply(prop, Number(range.value), { coalesce: true });
  });
  range.addEventListener("change", endEdit);
  num.addEventListener("input", () => {
    const v = Number(num.value);
    if (num.value !== "" && v > 0) apply(prop, v, { coalesce: true });
  });
  num.addEventListener("change", endEdit);
}

function setSize(id, value, unit) {
  $(id).value = value;
  const num = $(`${id}Num`);
  if (document.activeElement !== num) num.value = value;
  num.title = unit === "px" ? "pixels" : unit;
  $(id).closest(".annot-size-row").classList.toggle("ground", unit !== "px");
}

function bindRange(id, prop, fmt = (v) => v) {
  const input = $(id);
  input.addEventListener("input", () => {
    $(`${id}Value`).textContent = fmt(Number(input.value));
    apply(prop, Number(input.value), { coalesce: true });
  });
  input.addEventListener("change", endEdit);
}

function setRange(id, value, fmt = (v) => v) {
  $(id).value = value;
  $(`${id}Value`).textContent = fmt(value);
}

const pct = (v) => `${Math.round(v * 100)}%`;

function render() {
  const tool = annotTool();
  for (const b of $("annotTools").children) b.classList.toggle("active", b.dataset.tool === tool);
  $("annotHint").textContent = tool
    ? `${TOOLS.find((t) => t.key === tool).hint} Esc ends the tool.`
    : "Pick a tool to draw on the map. While one is on, map clicks go to it.";

  const ctx = context();
  $("annotStyle").hidden = !ctx;
  if (ctx) {
    const { kind, props, selected } = ctx;
    $("annotStyleTitle").textContent = selected ? `Selected: ${KINDS[kind].label}` : `New ${KINDS[kind].label.toLowerCase()}`;
    for (const row of $("annotStyle").querySelectorAll("[data-for]")) {
      const kinds = row.dataset.for.split(" ");
      row.hidden = !(kinds.includes("all") || kinds.includes(kind));
    }
    for (const b of $("annotSwatches").querySelectorAll(".annot-swatch[data-color]")) {
      b.classList.toggle("active", b.dataset.color.toLowerCase() === props.color.toLowerCase());
    }
    $("annotColor").value = props.color;
    if (kind === "marker") {
      buildIcons(props.color);
      for (const b of $("annotIcons").children) b.classList.toggle("active", b.dataset.icon === props.icon);
    }
    const label = $("annotLabel");
    label.disabled = !selected;
    label.placeholder = selected ? "Type a label" : "Place one, then type its label";
    if (document.activeElement !== label) label.value = selected ? props.label : "";
    $("annotUnit").value = props.unit;
    setSize("annotSize", props.iconSize, props.unit);
    setSize("annotTextSize", props.textSize, props.unit);
    setSize("annotWidth", props.width, props.unit);
    renderDims(selected);
    setRange("annotFill", props.fillOpacity, pct);
    $("annotBox").value = props.box;
    $("annotDashed").checked = props.dashed;
  }

  const sel = selectedAnnot();
  const m = measure(sel);
  $("annotInfo").textContent = !m
    ? ""
    : m.length !== undefined
      ? `Length ${fmtLength(m.length)}`
      : `Area ${fmtArea(m.area)}\nPerimeter ${fmtLength(m.perimeter)}`;

  $("annotUndoBtn").disabled = !canUndo();
  $("annotRedoBtn").disabled = !canRedo();
  $("annotDeleteBtn").disabled = !sel;
  $("annotClearBtn").disabled = !annotations().length;
  $("annotExportBtn").disabled = !annotations().length;
  const n = annotations().length;
  status(n ? "success" : "idle", n ? `${n} annotation${n === 1 ? "" : "s"}${annotVisible() ? "" : " (hidden)"}` : "No annotations");
}

// ---- Files --------------------------------------------------------------------

function saveGeoJSON() {
  const blob = new Blob([JSON.stringify(annotsGeoJSON(), null, 1)], { type: "application/geo+json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "annotations.geojson";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

async function importFile(file) {
  try {
    const n = importAnnots(JSON.parse(await file.text()));
    if (!n) throw new Error("No points, lines or polygons in it");
    annotEntry.set(true);
    status("success", `Added ${n} from ${file.name}`);
    setTimeout(render, 2500);
  } catch (err) {
    status("error", `${file.name}: ${err.message}`);
  }
}

// ---- Setup --------------------------------------------------------------------

export function setupAnnotatePanel() {
  setupAnnotLayers();
  buildTools();
  buildSwatches();
  buildIcons(newStyle.color);

  const panel = $("annotPanel");
  const open = () => !panel.classList.contains("collapsed");
  setupAnnotTools({ style: styleFor, active: open });
  // A tool doesn't outlive its panel: collapsing it gives the map its clicks back.
  new MutationObserver(() => {
    if (!open() && annotTool()) setAnnotTool(null);
  }).observe(panel, { attributes: true, attributeFilter: ["class"] });

  setupAnnotHandles();
  $("annotUnit").addEventListener("change", () => setUnit($("annotUnit").value));
  bindSize("annotSize", "iconSize");
  bindSize("annotTextSize", "textSize");
  bindSize("annotWidth", "width");
  for (const id of ["annotDimA", "annotDimB"]) {
    $(id).addEventListener("input", setDim);
    $(id).addEventListener("change", endEdit);
  }
  $("annotDimUnit").addEventListener("change", () => {
    try {
      localStorage.setItem(DIM_UNIT_KEY, $("annotDimUnit").value);
    } catch {
      // Blocked storage: it applies until the next render.
    }
    render();
  });
  bindRange("annotFill", "fillOpacity", pct);
  $("annotBox").addEventListener("change", () => apply("box", $("annotBox").value));
  $("annotDashed").addEventListener("change", () => apply("dashed", $("annotDashed").checked));
  const label = $("annotLabel");
  label.addEventListener("input", () => apply("label", label.value, { coalesce: true }));
  label.addEventListener("blur", endEdit);
  label.addEventListener("keydown", (e) => {
    // Enter finishes the label (Shift+Enter for a new line); Esc leaves it.
    if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") {
      e.preventDefault();
      label.blur();
    }
  });

  $("annotUndoBtn").addEventListener("click", () => {
    cancelDrawing();
    undo();
  });
  $("annotRedoBtn").addEventListener("click", redo);
  $("annotDeleteBtn").addEventListener("click", () => {
    const f = selectedAnnot();
    if (f) removeAnnot(f.properties.aid);
  });
  $("annotClearBtn").addEventListener("click", () => {
    if (confirm(`Remove all ${annotations().length} annotations? (Undo brings them back.)`)) clearAnnots();
  });
  $("annotExportBtn").addEventListener("click", saveGeoJSON);
  $("annotImportBtn").addEventListener("click", () => $("annotInput").click());
  $("annotInput").addEventListener("change", () => {
    const file = $("annotInput").files[0];
    $("annotInput").value = "";
    if (file) importFile(file);
  });

  const focusLabel = () => {
    label.focus();
    label.select();
  };
  onPlaced(focusLabel);
  onEditRequest(() => requestAnimationFrame(focusLabel));
  onToolChange(render);
  onAnnotChange((what) => {
    if (what === "draft") return;
    render();
  });

  layerGroup({ id: "annotate", label: "Annotations", order: 50 });
  annotEntry = layerEntry({
    key: "annotations",
    label: "Annotations",
    group: "annotate",
    default: true,
    show: () => setAnnotVisible(true),
    hide: () => setAnnotVisible(false),
  });
  annotEntry.onChange(() => {
    render();
    refreshAnnotHandles();
  });

  loadSavedAnnotations();
  render();
}
