// ====================================================================
// Sidebar panels: collapsing, the link's highlight, status lines
// ====================================================================
import { initialOpenPanels, openFromLink, savePanelOpen, syncUrl } from "./url.js";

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
    if (panel.dataset.urlKey) savePanelOpen(panel.dataset.urlKey, !panel.classList.contains("collapsed"));
    syncUrl();
  });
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
