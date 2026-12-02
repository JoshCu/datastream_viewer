// ====================================================================
// Display units for flow: m³/s (as loaded) or ft³/s. Data stays in m³/s
// everywhere; only what's shown converts. Conversion is keyed on the unit
// string, so anything not in m³/s (qkrig's mm/h, velocity, depth) passes
// through untouched. The choice is remembered in localStorage.
// ====================================================================
import { CFS_TO_CMS } from "./config.js";

const KEY = "flowUnits";
const CMS = "m³/s";
const CFS = "ft³/s";
const listeners = new Set();

function saved() {
  try {
    return localStorage.getItem(KEY) === "cfs" ? "cfs" : "cms";
  } catch {
    return "cms";
  }
}

let current = saved();

export const flowUnits = () => current;

export function setFlowUnits(units) {
  current = units === "cfs" ? "cfs" : "cms";
  try {
    localStorage.setItem(KEY, current);
  } catch {}
  for (const fn of listeners) fn(current);
}

export const onFlowUnitsChange = (fn) => listeners.add(fn);

const converts = (units) => current === "cfs" && units === CMS;

export const displayUnits = (units) => (converts(units) ? CFS : units);

export const toDisplay = (v, units) => (converts(units) ? v / CFS_TO_CMS : v);

// A whole series (typed array or array); returns the input when unchanged.
export const toDisplayValues = (values, units) =>
  converts(units) ? values.map((v) => v / CFS_TO_CMS) : values;
