// ====================================================================
// GeoPackages panel: drop or browse .gpkg files, then show/hide each package
// and each feature table in it, frame them, or remove them.
//
// A .gpkg dropped anywhere on the window lands here (and opens the panel).
// Other files dropped outside a drop zone are ignored rather than navigating
// the page away. Map work is in map/gpkg.js; this owns the DOM only.
// ====================================================================
import {
  addGpkgFile,
  fitGpkg,
  isGpkgFile,
  listGpkgs,
  onGpkgChange,
  removeGpkg,
  setGpkgLayerVisible,
  setGpkgVisible,
  setupGpkg,
} from "../map/gpkg.js";
import { setStatus } from "./panels.js";
import { registerPanelLayer, syncPanelLayers } from "./panellayers.js";

const $ = (id) => document.getElementById(id);
const status = (kind, text) => setStatus(kind, text, "gpkg");

const KIND_LABELS = {
  Point: "points",
  MultiPoint: "points",
  LineString: "lines",
  MultiLineString: "lines",
  Polygon: "polygons",
  MultiPolygon: "polygons",
  GeometryCollection: "mixed",
};

const FIT_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" /></svg>';

export function setupGpkgPanel() {
  setupGpkg();
  const zone = $("gpkgZone");
  const input = $("gpkgInput");
  zone.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    addFiles(input.files);
    input.value = "";
  });
  setupWindowDrop();

  registerPanelLayer("gpkgPanel", {
    name: "GeoPackages",
    isShowing: () => listGpkgs().some((p) => p.visible),
    canToggle: () => listGpkgs().length > 0,
    toggle: () => {
      const on = !listGpkgs().some((p) => p.visible);
      for (const p of listGpkgs()) setGpkgVisible(p.id, on);
    },
  });

  onGpkgChange(() => {
    render();
    syncPanelLayers();
  });
  render();
}

// The whole window accepts a drop. dragover has to be cancelled everywhere
// for drop to fire; names aren't readable until the drop itself.
function setupWindowDrop() {
  let depth = 0; // dragenter/leave fire per element crossed
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    depth++;
    document.body.classList.add("file-dragover");
  });
  window.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) document.body.classList.remove("file-dragover");
  });
  window.addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  // Capture phase, so a .gpkg dropped on the run upload zone comes here, not
  // into the run list.
  window.addEventListener(
    "drop",
    (e) => {
      depth = 0;
      document.body.classList.remove("file-dragover");
      if (!hasFiles(e)) return;
      const files = [...e.dataTransfer.files];
      const gpkgs = files.filter(isGpkgFile);
      if (gpkgs.length === files.length) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (gpkgs.length) {
        openPanel();
        addFiles(gpkgs);
      }
    },
    true,
  );
  // A drop nobody handled must not navigate away to the file.
  window.addEventListener("drop", (e) => e.preventDefault());
}

function openPanel() {
  const panel = $("gpkgPanel");
  if (panel.classList.contains("collapsed")) panel.querySelector(".panel-title").click();
}

async function addFiles(fileList) {
  for (const file of fileList) {
    if (!isGpkgFile(file)) {
      status("error", `${file.name} isn't a .gpkg`);
      continue;
    }
    status("loading", `Reading ${file.name}…`);
    try {
      const pkg = await addGpkgFile(file);
      const n = pkg.layers.reduce((a, l) => a + l.count, 0);
      status("success", `${file.name}: ${pkg.layers.length} layers, ${n.toLocaleString()} features`);
      fitGpkg(pkg.id);
    } catch (err) {
      console.error("GeoPackage error:", err);
      status("error", `${file.name}: ${err.message}`);
    }
  }
}

function checkbox(checked, onChange, title) {
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = checked;
  box.title = title;
  box.addEventListener("change", () => onChange(box.checked));
  return box;
}

function button(cls, title, html, onClick) {
  const b = document.createElement("button");
  b.className = cls;
  b.title = title;
  b.innerHTML = html;
  b.addEventListener("click", onClick);
  return b;
}

function kindsLabel(kinds) {
  const names = [...new Set(kinds.map((k) => KIND_LABELS[k] ?? k))];
  return names.join(" + ");
}

function render() {
  const list = $("gpkgList");
  const pkgs = listGpkgs();
  if (!pkgs.length) {
    const empty = document.createElement("div");
    empty.className = "upload-file-empty";
    empty.textContent = "No GeoPackages yet";
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(
    ...pkgs.map((pkg) => {
      const item = document.createElement("div");
      item.className = "upload-file-item";

      const head = document.createElement("div");
      head.className = "upload-file-row";
      const name = document.createElement("span");
      name.className = "upload-file-name";
      name.textContent = pkg.name;
      name.title = pkg.name;
      head.append(
        checkbox(pkg.visible, (on) => setGpkgVisible(pkg.id, on), "Show / hide this GeoPackage"),
        name,
        button("upload-file-fit", "Zoom to", FIT_ICON, () => fitGpkg(pkg.id)),
        button("upload-file-remove", "Remove", "&times;", () => removeGpkg(pkg.id)),
      );

      const layers = document.createElement("div");
      layers.className = "gpkg-layers";
      for (const layer of pkg.layers) {
        const row = document.createElement("label");
        row.className = "usgs-type gpkg-layer";
        if (!pkg.visible) row.classList.add("off");
        const swatch = document.createElement("span");
        swatch.className = "usgs-swatch";
        swatch.style.background = layer.style.color;
        const text = document.createElement("span");
        text.className = "usgs-type-name";
        text.textContent = layer.name;
        text.title = `${layer.name} · ${kindsLabel(layer.kinds)} · EPSG/SRS ${layer.srs}`;
        const count = document.createElement("span");
        count.className = "usgs-type-count";
        count.textContent = layer.count.toLocaleString();
        const fit = button("gpkg-fit", "Zoom to layer", FIT_ICON, (e) => {
          e.preventDefault();
          fitGpkg(pkg.id, layer.key);
        });
        row.append(
          checkbox(layer.visible, (on) => setGpkgLayerVisible(pkg.id, layer.key, on), "Show / hide layer"),
          swatch,
          text,
          count,
          fit,
        );
        layers.append(row);
      }
      item.append(head, layers);
      return item;
    }),
  );
}
