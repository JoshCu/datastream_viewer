// ====================================================================
// Builders for hydrograph provider sections (their load controls), in the
// side panel's own classes. Imports nothing.
// ====================================================================
export const DAY_MS = 24 * 3600 * 1000;

export function hydroRow(...children) {
  const row = document.createElement("div");
  row.className = "hydro-compare-row";
  row.append(...children);
  return row;
}

export function hydroNote(text = "") {
  const note = document.createElement("span");
  note.className = "hydro-compare-hint";
  note.textContent = text;
  return note;
}

export function hydroButton(text, title = "") {
  const b = document.createElement("button");
  b.className = "hydro-chip";
  b.textContent = text;
  if (title) b.title = title;
  return b;
}

export function hydroSelect(options, value, title = "") {
  const select = document.createElement("select");
  select.className = "hydro-select";
  if (title) select.title = title;
  select.replaceChildren(...options.map(([v, label]) => new Option(label, v)));
  if (value != null) select.value = value;
  return select;
}

export function dateInput(value, title, { min, max } = {}) {
  const input = document.createElement("input");
  input.type = "date";
  input.className = "hydro-select";
  input.title = title;
  if (min) input.min = min;
  if (max) input.max = max;
  input.value = value ?? "";
  return input;
}

// Two date inputs as [from 00:00, to 23:59:59.999] UTC ms, or null.
export function dateRangeMs(fromInput, toInput) {
  const ms = (input) => (input.value ? Date.parse(`${input.value}T00:00:00Z`) : NaN);
  const from = ms(fromInput);
  const to = ms(toInput);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  return [from, to + DAY_MS - 1];
}

export const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export function fmtMB(b) {
  return b < 1024 * 1024 ? `${(b / 1024).toFixed(0)} kB` : `${(b / 1024 / 1024).toFixed(1)} MB`;
}
