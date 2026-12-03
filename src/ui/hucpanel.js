// ====================================================================
// HUC Boundaries panel: a checkbox per level, mirroring its layer entry in
// the layers menu (map/huc.js).
// ====================================================================
import { HUC_LEVELS } from "../config.js";
import { hucEntry } from "../map/huc.js";

export function setupHucPanel() {
  const checkboxes = HUC_LEVELS.map(({ key, label, name, minzoom, color }) => {
    const row = document.createElement("label");
    row.className = "usgs-type";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.addEventListener("change", () => hucEntry(key).setByUser(checkbox.checked));
    const swatch = document.createElement("span");
    swatch.className = "usgs-swatch";
    swatch.style.background = color;
    const text = document.createElement("span");
    text.className = "usgs-type-name";
    text.textContent = `${label} · ${name}`;
    const zoom = document.createElement("span");
    zoom.className = "usgs-type-count";
    zoom.textContent = minzoom ? `z${minzoom}+` : "";
    zoom.title = minzoom ? `In the tiles from zoom ${minzoom}` : "";
    row.append(checkbox, swatch, text, zoom);
    document.getElementById("hucLevels").append(row);
    return { key, checkbox };
  });

  for (const { key, checkbox } of checkboxes) {
    const entry = hucEntry(key);
    checkbox.checked = entry.visible;
    entry.onChange((on) => (checkbox.checked = on));
  }
}
