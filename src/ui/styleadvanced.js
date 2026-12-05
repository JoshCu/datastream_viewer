// ====================================================================
// The advanced style editor: a style target's map layers as pretty-printed
// style-spec JSON (map/mapstyles.js, advancedStyleJson), editable, for what
// the colour / width / opacity controls can't say (zoom- or data-driven
// expressions, filters, zoom ranges, any paint or layout property). Shown
// collapsed under a target's controls in the style window and the Map Styles
// panel. Apply keeps what changed as overrides of the target (saved with it);
// "Clear overrides" drops them; the target's Reset does too.
//
//   const adv = advancedStyleSection(key, onChange);
//   parent.append(adv.el);  adv.refresh();   // after a reset
// ====================================================================
import {
  STYLE_SPEC_URL,
  advancedStyleJson,
  clearAdvancedStyle,
  hasAdvancedOverrides,
  setAdvancedStyle,
} from "../map/mapstyles.js";

export function advancedStyleSection(key, onChange = () => {}) {
  const details = document.createElement("details");
  details.className = "style-advanced";
  const summary = document.createElement("summary");
  summary.textContent = "Advanced (style JSON)";

  const hint = document.createElement("p");
  hint.className = "style-hint";
  const link = document.createElement("a");
  link.href = STYLE_SPEC_URL;
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = "MapLibre style spec";
  hint.append(
    "This target's layers as style JSON: edit any paint or layout property, the filter or the zoom range (see the ",
    link,
    "). Changes win over the controls above and are saved with them. Visibility is the layers menu's.",
  );

  const text = document.createElement("textarea");
  text.className = "style-json";
  text.spellcheck = false;
  text.wrap = "off";
  text.setAttribute("aria-label", "Style JSON");

  const status = document.createElement("p");
  status.className = "style-json-status";
  status.setAttribute("role", "status");

  const button = (label, title, fn) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn secondary style-json-btn";
    b.textContent = label;
    b.title = title;
    b.addEventListener("click", fn);
    return b;
  };
  const say = (msg, error = false) => {
    status.textContent = msg;
    status.classList.toggle("error", error);
  };

  const refresh = () => {
    if (!details.open) return;
    try {
      text.value = JSON.stringify(advancedStyleJson(key), null, 2);
      say(hasAdvancedOverrides(key) ? "Has overrides." : "");
    } catch (err) {
      text.value = "";
      say(`The map's style isn't ready: ${err.message}`, true);
    }
    clear.disabled = !hasAdvancedOverrides(key);
  };

  const apply = () => {
    let edited;
    try {
      edited = JSON.parse(text.value);
    } catch (err) {
      say(`Not valid JSON: ${err.message}`, true);
      return;
    }
    const problems = setAdvancedStyle(key, edited);
    if (problems.length) {
      say(problems.join("\n"), true);
      return;
    }
    onChange();
    refresh();
    say(hasAdvancedOverrides(key) ? "Applied." : "Nothing changed.");
  };

  const applyBtn = button("Apply", "Apply the JSON (Ctrl+Enter)", apply);
  const revert = button("Revert", "Show the layers as they are now, dropping unapplied edits", refresh);
  const clear = button("Clear overrides", "Drop what was applied here (the controls above stay)", () => {
    clearAdvancedStyle(key);
    onChange();
    refresh();
  });
  const actions = document.createElement("div");
  actions.className = "style-json-actions";
  actions.append(applyBtn, revert, clear);

  text.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      apply();
    } else if (e.key === "Tab" && !e.shiftKey) {
      // Indent rather than leave the box.
      e.preventDefault();
      text.setRangeText("  ", text.selectionStart, text.selectionEnd, "end");
    } else if (e.key === "Escape") {
      // The style window closes on Esc: not while typing here.
      e.stopPropagation();
      text.blur();
    }
  });
  // Read when opened, so a closed section costs nothing.
  details.addEventListener("toggle", refresh);

  details.append(summary, hint, text, actions, status);
  return { el: details, refresh };
}
