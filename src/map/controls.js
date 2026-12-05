// ====================================================================
// The map's own buttons under the zoom: 3D terrain and hillshade, which are
// the layers menu's "3D terrain" / "Hillshade" entries in another place
// (a click is the entry's eye, saved like it), and "Report an issue", which
// opens a new GitHub issue with the current view's link filled in.
// ====================================================================
import { getLayerEntry, onLayerEntriesChange } from "./layers.js";
import { iconButton } from "../ui/dom.js";

export const REPO_URL = "https://github.com/JoshCu/datastream_viewer";

const HILLSHADE_ICON =
  "M9.4,13.61,13,21H4l3.6-7.39A1,1,0,0,1,9.4,13.61Zm5.48-2.09a1,1,0,0,0-1.76,0l-2.49,4.62L13,21h7ZM3,21H21M6,3A3,3,0,1,0,9,6,3,3,0,0,0,6,3Z";
const STROKE = "fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;stroke-width:1.5px";
// A bug, for "Report an issue".
const BUG_ICON =
  "M8 2l1.9 1.9M16 2l-1.9 1.9M9 7.1V6a3 3 0 1 1 6 0v1.1M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6zM12 20v-9M6.5 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M20.97 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4";

// One layer entry as a toggle button: its state follows the entry, wherever
// it's changed from.
function entryButton(key, className, label, icon, iconStyle) {
  const button = icon
    ? iconButton(className, label, icon, { pathStyle: iconStyle })
    : Object.assign(document.createElement("button"), { type: "button", className });
  if (!icon) {
    const span = document.createElement("span");
    span.className = "maplibregl-ctrl-icon";
    span.setAttribute("aria-hidden", "true");
    button.append(span);
  }
  button.setAttribute("aria-label", label);
  button.addEventListener("click", () => getLayerEntry(key)?.toggle());
  const sync = () => {
    const on = !!getLayerEntry(key)?.visible;
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", String(on));
    button.title = `${on ? "Hide" : "Show"} ${label.toLowerCase()}`;
    // MapLibre's own terrain icons.
    if (key === "terrain") {
      button.classList.toggle("maplibregl-ctrl-terrain", !on);
      button.classList.toggle("maplibregl-ctrl-terrain-enabled", on);
    }
  };
  sync();
  onLayerEntriesChange(sync);
  return button;
}

export class TerrainControl {
  onAdd() {
    this._container = document.createElement("div");
    this._container.className = "maplibregl-ctrl maplibregl-ctrl-group";
    this._container.append(
      entryButton("terrain", "maplibregl-ctrl-terrain", "3D terrain"),
      entryButton("hillshade", "maplibregl-ctrl-hillshade", "Hillshade", HILLSHADE_ICON, STROKE),
    );
    return this._container;
  }
  onRemove() {
    this._container.remove();
  }
}

// The new-issue page, with the view's link (state included) in the body.
// GitHub takes the body in the URL, so a very long link is cut short.
export function newIssueUrl() {
  const page = location.href.length > 4000 ? location.href.slice(0, 4000) + "…" : location.href;
  const body = [
    "**What happened**",
    "",
    "",
    "**What I expected**",
    "",
    "",
    "---",
    `View: ${page}`,
    `Browser: ${navigator.userAgent}`,
  ].join("\n");
  return `${REPO_URL}/issues/new?body=${encodeURIComponent(body)}`;
}

export class ReportIssueControl {
  onAdd() {
    this._container = document.createElement("div");
    this._container.className = "maplibregl-ctrl maplibregl-ctrl-group";
    const button = iconButton("maplibregl-ctrl-report", "Report an issue on GitHub", BUG_ICON, { pathStyle: STROKE });
    button.setAttribute("aria-label", "Report an issue on GitHub");
    button.addEventListener("click", () => window.open(newIssueUrl(), "_blank", "noopener"));
    this._container.append(button);
    return this._container;
  }
  onRemove() {
    this._container.remove();
  }
}
