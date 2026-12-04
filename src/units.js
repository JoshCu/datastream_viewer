// ====================================================================
// Display units for flow: m³/s (as loaded) or ft³/s. Data stays in m³/s
// everywhere; only what's shown converts. Conversion is keyed on the unit
// string, so anything not in m³/s (qkrig's mm/h, velocity, depth) passes
// through untouched. The choice is the `units` setting (ui/settings.js):
// remembered, and carried by a link.
// ====================================================================
import { CFS_TO_CMS } from "./config.js";
import { setting } from "./ui/settings.js";

const LEGACY_KEY = "flowUnits";
const CMS = "m³/s";
const CFS = "ft³/s";
const listeners = new Set();

// The `units` component (ui/settings.js): remembered, and in a link.
const units = setting({
  key: "units",
  label: "Flow units",
  default: "cms",
  decode: (s) => (s === "cfs" || s === "cms" ? s : undefined),
  summary: (v) => (v === "cfs" ? CFS : CMS),
  legacy: () => {
    try {
      const v = localStorage.getItem(LEGACY_KEY);
      localStorage.removeItem(LEGACY_KEY);
      return v === "cfs" || v === "cms" ? v : undefined;
    } catch {
      return undefined;
    }
  },
});

let current = units.value;
units.onChange((v) => {
  current = v;
  for (const fn of listeners) fn(current);
});

export const flowUnits = () => current;

// The units picker: an app change, so it's saved.
export function setFlowUnits(next) {
  units.set(next === "cfs" ? "cfs" : "cms");
}

// Returns a function that unsubscribes.
export const onFlowUnitsChange = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

const converts = (units) => current === "cfs" && units === CMS;

export const displayUnits = (units) => (converts(units) ? CFS : units);

export const toDisplay = (v, units) => (converts(units) ? v / CFS_TO_CMS : v);

// A whole series (typed array or array); returns the input when unchanged.
export const toDisplayValues = (values, units) =>
  converts(units) ? values.map((v) => v / CFS_TO_CMS) : values;
