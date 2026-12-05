// ====================================================================
// The layers menu: a button at the bottom left of the map that opens a list
// of every layer entry (map/layers.js), grouped, each with an eye. Entries
// that can't show right now are greyed with their hint; those whose panels
// are hidden in the panel settings menu aren't listed. A group with
// `eye: true` gets an eye on its heading too (hide all, restore the set).
// Rebuilt whenever an entry or group changes.
// ====================================================================
import {
  listedLayerEntries,
  layerGroups,
  onLayerEntriesChange,
  groupVisible,
  toggleGroup,
} from "../map/layers.js";
import { openStyleWindow } from "./stylewindow.js";

const $ = (id) => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";

const EYE_ON = ["M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"];
const EYE_OFF = [
  "M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94",
  "M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19",
  "M1 1l22 22",
];
const GEAR = [
  "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
];

function icon(paths) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

function eyeButton(on, label, onClick, disabled = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "layers-eye" + (on ? " on" : "");
  b.title = `${on ? "Hide" : "Show"} ${label}`;
  b.setAttribute("aria-pressed", String(on));
  b.disabled = disabled;
  b.appendChild(icon(on ? EYE_ON : EYE_OFF));
  b.addEventListener("click", onClick);
  return b;
}

function entryRow(e) {
  const available = e.available();
  const row = document.createElement("div");
  row.className = "layers-row" + (e.visible ? "" : " off") + (available ? "" : " unavailable");
  row.dataset.key = e.key;
  if (!available && e.hint) row.title = e.hint;
  // A hidden entry can't be turned on while unavailable; a showing one can
  // always be turned off.
  row.append(eyeButton(e.visible, e.label, () => e.toggle(), !available && !e.visible));
  const label = document.createElement("span");
  label.className = "layers-row-label";
  label.textContent = e.label;
  row.append(label);
  if (e.style) {
    const gear = document.createElement("button");
    gear.type = "button";
    gear.className = "layers-gear";
    gear.title = `${e.label} style`;
    gear.appendChild(icon(GEAR));
    gear.addEventListener("click", () => openStyleWindow(e.style));
    row.append(gear);
  }
  return row;
}

function groupBox(g, entries, groups) {
  const members = entries.filter((e) => e.group === g.id);
  const children = groups.filter((c) => c.parent === g.id).map((c) => groupBox(c, entries, groups)).filter(Boolean);
  if (!members.length && !children.length) return null;
  const box = document.createElement("div");
  box.className = g.parent ? "layers-group layers-subgroup" : "layers-group";
  box.dataset.group = g.id;
  const title = document.createElement("div");
  title.className = "layers-group-title";
  if (g.eye) title.append(eyeButton(groupVisible(g.id), g.label, () => toggleGroup(g.id)));
  const name = document.createElement("span");
  name.className = "layers-group-name";
  name.textContent = g.label;
  name.title = g.label;
  title.append(name);
  box.append(title, ...members.map(entryRow), ...children);
  return box;
}

function render() {
  const list = $("layersMenuList");
  if (!list || $("layersMenuPanel").hidden) return;
  // Entries whose panels are all hidden aren't listed (map/layers.js).
  const entries = listedLayerEntries();
  const groups = layerGroups();
  const out = groups.filter((g) => !g.parent || !groups.some((p) => p.id === g.parent)).map((g) => groupBox(g, entries, groups));
  // Entries naming no known group go last, under "Other".
  const known = new Set(groups.map((g) => g.id));
  const loose = entries.filter((e) => !known.has(e.group));
  if (loose.length) out.push(groupBox({ id: null, label: "Other" }, loose.map((e) => ({ ...e, group: null, toggle: e.toggle })), []));
  list.replaceChildren(...out.filter(Boolean));
}

function setOpen(open) {
  $("layersMenuPanel").hidden = !open;
  $("layersMenuBtn").setAttribute("aria-expanded", String(open));
  if (open) render();
}

export function setupLayersMenu() {
  const menu = $("layersMenu");
  const button = $("layersMenuBtn");
  if (!menu || !button) return;
  button.addEventListener("click", () => setOpen($("layersMenuPanel").hidden));
  onLayerEntriesChange(render);
  document.addEventListener("pointerdown", (e) => {
    // The style window a gear opened keeps the menu up while it's used.
    if ($("layersMenuPanel").hidden || menu.contains(e.target) || $("styleWindow")?.contains(e.target)) return;
    setOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || $("layersMenuPanel").hidden) return;
    setOpen(false);
    button.focus();
  });
}
