// ====================================================================
// The HUC boundaries plugin: a checkbox per level in its panel, mirroring
// the level's layer entry (huc.js); the hydrologic units under the cursor as
// a hover section; and units by code or name as a search provider
// (hucindex.js), "huc 1027" / "huc8 kansas" asking it alone.
// ====================================================================
import { HUC_LEVELS, hucAt, hucEntry, markHuc, setupHuc, shownHucLevels } from "./huc.js";
import { hucBounds, hucIndexError, hucIndexLoaded, loadHucIndex, parseHucQuery, searchHucs, setupHucIndex } from "./hucindex.js";

let ctx = null;

export default function setup(c) {
  ctx = c;
  setupHuc(ctx);
  setupHucIndex(ctx);
  buildPanel();

  ctx.hover.section({
    order: 30,
    enabled: () => shownHucLevels().length > 0,
    rows: (point) => {
      const units = hucAt(point);
      if (!units.length) return null;
      return {
        title: "Hydrologic units",
        // Some units have no name in the tiles, only their code in its place.
        rows: units.map(({ level, huc, name }) => [level.label, name && name !== huc ? `${huc} · ${name}` : huc]),
      };
    },
  });

  ctx.search.add({
    order: 20,
    prefix: (text) => parseHucQuery(text) !== null,
    open: (refresh) =>
      hucIndexLoaded() ||
      loadHucIndex().then(refresh, (err) => {
        console.error("HUC list failed to load:", err);
        refresh();
      }),
    suggest(text) {
      const q = parseHucQuery(text);
      if (q) {
        if (hucIndexError()) return [{ note: `HUC list failed to load: ${hucIndexError().message}` }];
        if (!hucIndexLoaded()) return [{ note: "HUC list loading…" }];
        if (!q.query) return [{ note: "Type a HUC code or name" }];
        const units = searchHucs(q.query, { level: q.level });
        return units.length ? units.map(item) : [{ note: "No matching hydrologic units" }];
      }
      return searchHucs(text).map(item);
    },
    clear: () => markHuc(),
  });
}

// A unit as a search row: framed and outlined when chosen.
function item(unit) {
  const { level, huc, name } = unit;
  return {
    text: name || `${level.label} ${huc}`,
    sub: name ? `${level.label} · ${huc}` : level.name,
    title: `${level.name} ${huc}`,
    color: level.color,
    async run(search) {
      search.setText(name || huc);
      const current = search.begin();
      const bounds = await hucBounds(unit);
      if (!current()) return;
      markHuc(level.key, huc);
      search.frame(bounds);
      search.setStatus(`${level.label} · ${level.name} · ${huc}`);
    },
  };
}

function buildPanel() {
  for (const { key, label, name, minzoom, color } of HUC_LEVELS) {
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
    ctx.$("hucLevels").append(row);
    const entry = hucEntry(key);
    checkbox.checked = entry.visible;
    entry.onChange((on) => (checkbox.checked = on));
  }
}
