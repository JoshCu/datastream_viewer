// ====================================================================
// Sidebar panels: collapsing, the link's highlight, status lines
// ====================================================================
import { initialOpenPanels, openFromLink, savePanelOpen, syncUrl } from "./url.js";
import { layerEntries, panelLayerEntries } from "../map/layers.js";

// Collapsing a panel this soon after opening it hides again the layers the
// opening showed (a look inside, not a choice to show them).
const PANEL_LAYER_UNDO_MS = 5000;

// Makes the whole title bar of every panel that has a `.panel-collapse-toggle`
// button collapse/expand its ancestor `.panel` (data-source panels like S3
// browse and file upload). The button is inside the title, so one listener
// on the title covers clicks on the arrow too.
//
// Panels named in the URL's `open` list start expanded, with a brief aura so
// whoever followed the link sees what they were sent to; toggling rewrites
// the URL so the current layout is always shareable.
export function initCollapsiblePanels() {
  const toOpen = initialOpenPanels();
  document.querySelectorAll(".panel-collapse-toggle").forEach((btn) => {
    makeCollapsible(btn.closest(".panel"), toOpen);
  });
  // No syncUrl() here: setupS3Browser still has to read bucket/path, and its
  // first breadcrumb update normalizes the URL.
}

// One panel's title collapses and expands it; open now if `toOpen` has its
// key. Also used for plugin panels (plugins/host.js), added after the rest.
export function makeCollapsible(panel, toOpen = initialOpenPanels()) {
  const title = panel.querySelector(".panel-title");
  if (toOpen.has(panel.dataset.urlKey)) {
    panel.classList.remove("collapsed");
    if (openFromLink()) highlightPanel(panel);
  }
  title.addEventListener("click", () => {
    panel.classList.toggle("collapsed");
    panel.classList.remove("url-highlight");
    if (panel.classList.contains("collapsed")) undoPanelLayers(panel);
    else showPanelLayers(panel);
    if (panel.dataset.urlKey) savePanelOpen(panel.dataset.urlKey, !panel.classList.contains("collapsed"));
    syncUrl();
  });
}

// ---- A panel's layers -----------------------------------------------

// panel -> { at, entries }: what its last opening turned on, and when.
const shownByOpening = new WeakMap();

// Opening a panel shows its layers (map/layers.js, `withPanel`) as code
// does (URL only, not saved), and remembers every entry that was hidden
// until now and isn't any more: showing one may turn others on (the water
// level turns the terrain on).
function showPanelLayers(panel) {
  if (!panel.id) return;
  const show = panelLayerEntries(panel.id).filter((e) => !e.chosen && e.available());
  if (!show.length) return shownByOpening.delete(panel);
  const before = new Set(layerEntries().filter((e) => e.chosen));
  for (const e of show) e.set(true);
  const turnedOn = layerEntries().filter((e) => e.chosen && !before.has(e));
  shownByOpening.set(panel, { at: performance.now(), entries: turnedOn });
}

// Collapsed soon after: hide what the opening showed, unless it's been
// hidden meanwhile or the user has set it with its eye since.
function undoPanelLayers(panel) {
  const opened = shownByOpening.get(panel);
  shownByOpening.delete(panel);
  if (!opened || performance.now() - opened.at > PANEL_LAYER_UNDO_MS) return;
  for (const e of opened.entries) if (e.chosen && e.userChangedAt < opened.at) e.set(false);
}

function highlightPanel(panel) {
  panel.classList.add("url-highlight");
  // animationend bubbles, and children (spinners, status dots) animate too.
  const done = (e) => {
    if (e.target !== panel) return;
    panel.classList.remove("url-highlight");
    panel.removeEventListener("animationend", done);
  };
  panel.addEventListener("animationend", done);
  panel.scrollIntoView({ block: "nearest" });
}

// ---- Status lines ---------------------------------------------------

// The dot class per status, shared by the sidebar status lines and the
// per-row dots in the upload list.
export const STATUS_DOT_CLASS = {
  pending: "",
  idle: "",
  loading: "loading",
  loaded: "success",
  success: "success",
  error: "error",
};

// Update a "<dot> <text>" status line. `prefix` selects which one: "" is the
// S3/load status, "diff" is the upload panel's diff status.
export function setStatus(kind, text, prefix = "") {
  const id = (suffix) =>
    prefix ? `${prefix}Status${suffix}` : `status${suffix}`;
  const dot = document.getElementById(id("Dot"));
  const label = document.getElementById(id("Text"));
  if (dot) dot.className = `status-dot ${STATUS_DOT_CLASS[kind] ?? ""}`.trim();
  if (label) label.textContent = text;
}
