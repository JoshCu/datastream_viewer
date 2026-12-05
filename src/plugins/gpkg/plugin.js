// ====================================================================
// The GeoPackages plugin: drop or browse .gpkg files, then show/hide each
// package and each feature table in it, frame them, or remove them.
//
// A .gpkg dropped anywhere on the window lands here (ctx.files; even on the
// run upload zone) and opens the panel. Map work is in gpkg.js; this owns
// the DOM, the layers-menu rows and the style targets. Local files can't be
// in a link, so none of it is in `layers=` or saved: the entries are
// `persist: false` and the style targets `session: true`.
// ====================================================================
import {
  GPKG_STYLE_PROPS,
  gpkgLayerIds,
  setGpkgLayerStyle,
  addGpkgFile,
  fitGpkg,
  isGpkgFile,
  listGpkgs,
  onGpkgChange,
  removeGpkg,
  setGpkgLayerVisible,
  setGpkgVisible,
  setupGpkg,
} from "./gpkg.js";

let ctx;
const $ = (id) => ctx.$(id);
const status = (kind, text) => ctx.status(kind, text);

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

export default function setup(c) {
  ctx = c;
  setupGpkg(ctx);
  const zone = $("gpkgZone");
  const input = $("gpkgInput");
  zone.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    addFiles(input.files);
    input.value = "";
  });
  ctx.files.accept({
    match: isGpkgFile,
    priority: 10,
    onDrop: (files) => {
      ctx.open();
      addFiles(files);
    },
  });

  onGpkgChange(() => {
    if (!ctx.root.isConnected) return; // turned off: the host has taken it all down
    render();
    syncEntries();
  });
  render();
}

// The layers menu: a sub-group per package (under the plugin's group),
// whose header eye is the package's switch, and an entry per feature table
// with a gear for its session style target.
const groupId = (pkg) => String(pkg.id);
const tableId = (pkg, layer) => `${pkg.id}:${layer.key}`;
const shown = new Map(); // package id -> { entries: Map(table id -> entry), targets: [] }

// Registering a style target applies it, which repaints and so emits a
// change: that nested call is folded into this one.
let syncing = false;
let again = false;
function syncEntries() {
  if (syncing) {
    again = true;
    return;
  }
  syncing = true;
  try {
    do {
      again = false;
      syncOnce();
    } while (again);
  } finally {
    syncing = false;
  }
}

function syncOnce() {
  const pkgs = listGpkgs();
  for (const [id, made] of shown) {
    if (pkgs.some((p) => p.id === id)) continue;
    made.targets.forEach((t) => t.remove());
    ctx.layers.removeGroup(String(id));
    shown.delete(id);
  }
  for (const pkg of pkgs) {
    const group = {
      id: groupId(pkg),
      label: pkg.name,
      eye: true,
      visible: () => pkg.visible,
      toggle: () => setGpkgVisible(pkg.id, !pkg.visible),
    };
    if (!shown.has(pkg.id)) shown.set(pkg.id, { entries: new Map(), targets: [] });
    const made = shown.get(pkg.id);
    for (const layer of pkg.layers) {
      const id = tableId(pkg, layer);
      const entry = made.entries.get(id);
      if (entry) {
        entry.set(layer.visible);
        continue;
      }
      const initial = { ...layer.style };
      made.targets.push(
        ctx.style.target({
          key: id,
          group: pkg.name,
          label: layer.name,
          session: true,
          layers: gpkgLayerIds(pkg.id, layer.key),
          props: Object.fromEntries(Object.entries(GPKG_STYLE_PROPS).map(([k, p]) => [k, { ...p, def: initial[k] }])),
          apply: (v) => setGpkgLayerStyle(pkg.id, layer.key, v),
        }),
      );
      made.entries.set(
        id,
        ctx.layers.entry({
          id,
          label: layer.name,
          group,
          persist: false,
          default: layer.visible,
          available: () => pkg.visible,
          hint: "The GeoPackage is hidden",
          style: id,
          show: () => layer.visible || setGpkgLayerVisible(pkg.id, layer.key, true),
          hide: () => layer.visible && setGpkgLayerVisible(pkg.id, layer.key, false),
        }),
      );
    }
  }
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
