// ====================================================================
// The style window: one style target's controls in a floating window
// centred on the screen, opened by a layers-menu row's gear. It doesn't block
// the map, so edits show live; × or Esc closes it, and opening another
// target replaces it. The Map Styles panel (ui/stylepanel.js) is the other
// view of the same values, and is rebuilt when the window closes.
//
// A target is a STYLE_TARGETS key (map/mapstyles.js, saved), or an inline
// target for something styled per session (a GeoPackage table):
//   { label, hint?, props, values: () => {…}, set(prop, value), reset?() }
// ====================================================================
import { STYLE_TARGETS, isStyleDefault, resetStyle, setStyleValue, styleValues } from "../map/mapstyles.js";
import { refreshStylePanel, styleControl } from "./stylepanel.js";

const $ = (id) => document.getElementById(id);

// A registered target as an inline one.
function resolve(target) {
  if (typeof target !== "string") return target;
  const t = STYLE_TARGETS.find((x) => x.key === target);
  if (!t) return null;
  return {
    label: t.group ? `${t.group}: ${t.label}` : t.label,
    hint: t.hint,
    props: t.props,
    values: () => styleValues(t.key),
    set: (k, v) => setStyleValue(t.key, k, v),
    reset: () => resetStyle(t.key),
    isDefault: () => isStyleDefault(t.key),
  };
}

let current = null;

function render() {
  const t = current;
  $("styleWindowTitle").textContent = t.label;
  $("styleWindowTitle").title = t.label;
  const hint = $("styleWindowHint");
  hint.textContent = t.hint ?? "";
  hint.hidden = !t.hint;
  const reset = $("styleWindowReset");
  reset.hidden = !t.reset;
  const v = t.values();
  const controls = Object.entries(t.props).map(([k, spec]) => {
    const c = styleControl(spec, v[k], (val) => {
      t.set(k, val);
      syncReset();
    });
    return c.row;
  });
  $("styleWindowBody").replaceChildren(...controls);
  const syncReset = () => {
    if (t.reset) reset.disabled = !!t.isDefault?.();
  };
  syncReset();
}

export function openStyleWindow(target) {
  const t = resolve(target);
  if (!t) return;
  current = t;
  render();
  $("styleWindow").hidden = false;
  $("styleWindowClose").focus({ preventScroll: true });
}

export function closeStyleWindow() {
  if ($("styleWindow").hidden) return;
  $("styleWindow").hidden = true;
  current = null;
  refreshStylePanel();
}

export function setupStyleWindow() {
  $("styleWindowClose").addEventListener("click", closeStyleWindow);
  $("styleWindowReset").addEventListener("click", () => {
    current?.reset?.();
    if (current) render();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("styleWindow").hidden) closeStyleWindow();
  });
}
