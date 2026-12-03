// ====================================================================
// The Share popover (the share button in the sidebar header): one row per
// link-able setting (ui/settings.js) with a summary of its current value, a
// tick for whether it goes in the link, and the link itself.
//
// A component at its default starts unticked; the user's ticks are
// remembered (the store's own `share` value), so someone who never shares
// the camera doesn't have to untick it every time. Map styles are the
// exception: personal, so unticked every time the popover opens and never
// remembered, and only in the link the user ticks them for.
// ====================================================================
import { settingComponents, shareLink, storedValue, storeValue } from "./settings.js";

const $ = (id) => document.getElementById(id);
const STORE = "share";
// Never remembered ticked: personal, shared only on request.
const ASK_EACH_TIME = new Set(["styles"]);

let ticks = {}; // key -> bool, for this opening

// Row order: the core's in this order, then anything else as registered,
// with map styles last.
const ORDER = ["plugins", "layers", "map", "open", "s3", "time", "run", "units"];
const rank = (c) => (c.key === "styles" ? 1e9 : ORDER.includes(c.key) ? ORDER.indexOf(c.key) : ORDER.length);

const shareable = () =>
  settingComponents()
    .filter((c) => c.share)
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .map(({ c }) => c);

function initialTicks() {
  const saved = storedValue(STORE, {});
  const out = {};
  for (const c of shareable()) {
    if (ASK_EACH_TIME.has(c.key)) out[c.key] = false;
    else if (typeof saved[c.key] === "boolean") out[c.key] = saved[c.key];
    else out[c.key] = !c.isDefault();
  }
  return out;
}

function updateLink() {
  const link = shareLink(Object.keys(ticks).filter((k) => ticks[k]));
  $("shareLink").value = link;
  $("shareOpen").href = link;
}

function buildRow(c) {
  const row = document.createElement("li");
  row.className = "panel-settings-row";
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  check.checked = ticks[c.key];
  check.addEventListener("change", () => {
    ticks[c.key] = check.checked;
    if (!ASK_EACH_TIME.has(c.key)) {
      storeValue(STORE, { ...storedValue(STORE, {}), [c.key]: check.checked });
    }
    updateLink();
  });
  const name = document.createElement("span");
  name.className = "share-label";
  name.textContent = c.label;
  const summary = document.createElement("span");
  summary.className = "share-summary";
  summary.textContent = c.summary() || "—";
  summary.title = summary.textContent;
  label.append(check, name, summary);
  row.append(label);
  return row;
}

function setOpen(open) {
  if (open) {
    ticks = initialTicks();
    $("shareList").replaceChildren(...shareable().map(buildRow));
    $("shareCopy").textContent = "Copy";
    updateLink();
  }
  $("sharePopover").hidden = !open;
  $("shareBtn").setAttribute("aria-expanded", String(open));
}

async function copy() {
  const button = $("shareCopy");
  try {
    await navigator.clipboard.writeText($("shareLink").value);
    button.textContent = "Copied";
  } catch {
    // No clipboard permission: select it for a manual copy.
    $("shareLink").select();
    button.textContent = "Press Ctrl+C";
  }
  setTimeout(() => (button.textContent = "Copy"), 1500);
}

export function setupSharePanel() {
  const popover = $("sharePopover");
  const button = $("shareBtn");
  button.addEventListener("click", () => setOpen(popover.hidden));
  $("shareCopy").addEventListener("click", copy);
  $("shareLink").addEventListener("focus", (e) => e.target.select());

  document.addEventListener("pointerdown", (e) => {
    if (!popover.hidden && !popover.contains(e.target) && !button.contains(e.target)) setOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || popover.hidden) return;
    setOpen(false);
    button.focus();
  });
}
