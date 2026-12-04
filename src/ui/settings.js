// ====================================================================
// The settings store: every link-able or remembered piece of state is a
// component registered here (docs/plugins.md, "URL, saved settings and
// sharing"). A component's value starts from
//   1. the URL, if it has the component's parameter(s) and they decode;
//   2. else what's saved in localStorage (if it's remembered);
//   3. else its default.
// Writes:
//   set(v)   an app change (a click, a typed value): URL, and saved if
//            `remember`
//   note(v)  a change made by code reacting to something else: URL only
// so opening a link changes nothing saved until the user changes something
// themselves, and then only that component.
//
// The address bar mirrors the current state (replaceState). A component
// is written there once it has changed or if it came in the URL, so a plain
// visit's URL stays plain and a reload resolves the rest the same way.
// `mirror: false` keeps a component out of the address bar unless it arrived
// there (then it's kept up to date for that visit); `url: false` keeps it out
// of URLs altogether (the panel layout).
//
// `merge: "keys"` is for set-like components (`layers`, later `open` and
// `plugins`): the value is a Set of keys, saved per key, and setKey(k, on)
// saves only that key, merged into what's saved. A link that showed the rain
// track doesn't add rain to someone's usual set when they then turn on
// something else.
//
// Everything saved lives under one localStorage entry (STORAGE_KEY), as the
// encoded string per component, or { key: bool } for a merge component. A
// component may name a `legacy()` reader for where it used to be saved;
// it's read (and expected to clear the old place) the first time the store
// has nothing for it.
//
// A leaf: imports nothing, so anything may register a component.
// ====================================================================

const STORAGE_KEY = "settings";

const components = new Map(); // key -> component, in registration order
const anyListeners = new Set();

// ---- Storage -----------------------------------------------------------

function readStore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    return s && typeof s === "object" ? s : {};
  } catch {
    return {};
  }
}

function writeStored(key, value) {
  const s = readStore();
  if (value === undefined) delete s[key];
  else s[key] = value;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Storage full or blocked: the URL still has it.
  }
}

// ---- URL ---------------------------------------------------------------

const searchParams = () => new URLSearchParams(window.location.search);

// Keep lists, paths and cameras readable (open=s3,sim rather than
// open=s3%2Csim).
function tidy(params) {
  return params.toString().replace(/%2C/g, ",").replace(/%2F/g, "/");
}

// replaceState, not pushState: nothing handles popstate, so history entries
// would only make the back button appear to do nothing.
function replaceUrl(url) {
  url.search = tidy(url.searchParams);
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
}

// ---- Components ----------------------------------------------------------

const asArray = (v) => (Array.isArray(v) ? v : [v]);
const setEq = (a, b) => a.size === b.size && [...a].every((k) => b.has(k));

// Register a component:
//   key       its name (and, by default, its one query parameter)
//   label     the Share popover's row label
//   default   the value with nothing in the URL or saved
//   encode    value -> string for a one-parameter component, or an array
//             of strings (null to leave one out) matching `params`; omit
//             for plain strings
//   decode    the reverse (a string, or an array matching `params`);
//             throw or return undefined if malformed. A URL value's decode
//             gets the saved-or-default value too, for a relative form
//             (plugins=+nexrad,-sim)
//   params    query parameter names, when not just [key] (bucket + path)
//   remember  save app changes to localStorage (default true)
//   merge     "keys": a Set of keys saved per key (see above)
//   mirror    false: kept out of the address bar unless it arrived there
//   url       false: never in a URL (and not in the Share popover)
//   summary   value -> short text for the Share popover
//   legacy    () -> saved value from before the store, or undefined
//   share     false: left out of the Share popover
//   live      () -> the value as it is right now, for the Share popover,
//             when the component is only noted now and then (the camera)
export function setting(opts) {
  const {
    key,
    label = key,
    encode = (v) => v,
    decode = (s) => s,
    params = [key],
    remember = true,
    merge,
    mirror = true,
    url = true,
    summary,
    legacy,
  } = opts;
  if (components.has(key)) throw new Error(`Setting ${key} registered twice`);
  const isSet = merge === "keys";
  const def = isSet ? new Set(opts.default) : opts.default;
  const listeners = new Set();

  const toParams = (v) => (params.length === 1 ? [encode(v)] : asArray(encode(v)));
  const same = (a, b) =>
    isSet ? setEq(a, b) : a === b || JSON.stringify(toParams(a)) === JSON.stringify(toParams(b));

  // What's saved (or the legacy value), decoded; undefined if nothing.
  const fromStore = () => {
    if (!remember) return undefined;
    let saved = readStore()[key];
    if (saved === undefined && legacy) {
      saved = legacy();
      if (saved !== undefined) writeStored(key, saved);
    }
    if (saved === undefined) return undefined;
    try {
      if (!isSet) return decode(saved);
      if (!saved || typeof saved !== "object") return undefined;
      const v = new Set(def);
      for (const [k, on] of Object.entries(saved)) {
        if (on) v.add(k);
        else v.delete(k);
      }
      return v;
    } catch {
      return undefined;
    }
  };
  const stored = fromStore();
  // The value a URL value may be relative to (plugins=+nexrad).
  const base = () => (stored !== undefined ? stored : isSet ? new Set(def) : def);

  // Where it starts.
  let fromUrl = false;
  let value;
  if (url) {
    const sp = searchParams();
    if (params.some((p) => sp.has(p))) {
      const raw = params.map((p) => sp.get(p));
      try {
        const v = decode(params.length === 1 ? raw[0] : raw, base());
        if (v !== undefined) {
          value = isSet ? new Set(v) : v;
          fromUrl = true;
        }
      } catch (err) {
        console.warn(`Ignoring malformed ${params.join("/")} in the URL`, err);
      }
      if (!fromUrl) console.warn(`Ignoring malformed ${params.join("/")} in the URL`);
    }
  }
  if (!fromUrl) value = stored;
  if (value === undefined) value = isSet ? new Set(def) : def;

  const current = () => opts.live?.() ?? value;

  // In the address bar from now on (it came in it, or has changed).
  let shown = fromUrl;

  const writeUrl = () => {
    if (!url || (!mirror && !fromUrl)) return;
    const u = new URL(window.location.href);
    const enc = isSet ? [encode([...value])] : toParams(value);
    params.forEach((p, i) => {
      const s = enc[i];
      if (s == null) u.searchParams.delete(p);
      else u.searchParams.set(p, s);
    });
    replaceUrl(u);
  };

  const changed = () => {
    for (const fn of listeners) fn(c.value);
    for (const fn of anyListeners) fn(c);
  };

  const c = {
    key,
    label,
    params,
    isSet,
    remember,
    url,
    share: opts.share !== false && url,
    get value() {
      return value;
    },
    get default() {
      return def;
    },
    get fromUrl() {
      return fromUrl;
    },
    isDefault: () => same(current(), def),
    // The query parameters for this value, for a Share link: [[name, string]].
    linkParams(v = current()) {
      const enc = isSet ? [encode([...v])] : toParams(v);
      return params.map((p, i) => [p, enc[i]]).filter(([, s]) => s != null);
    },
    summary: () => {
      const v = current();
      return summary ? summary(v) : isSet ? [...v].join(", ") : String(encode(v) ?? "");
    },
    // A change made by code: URL only.
    note(v) {
      if (isSet) v = new Set(v);
      if (same(v, value) && shown) return;
      const differs = !same(v, value);
      value = v;
      shown = true;
      writeUrl();
      if (differs) changed();
    },
    // An app change: URL, and saved.
    set(v) {
      c.note(v);
      if (!remember) return;
      if (isSet) {
        const saved = {};
        for (const k of new Set([...def, ...value])) saved[k] = value.has(k);
        writeStored(key, saved);
      } else {
        writeStored(key, encode(value));
      }
    },
    // Merge components: one key on or off.
    has: (k) => isSet && value.has(k),
    noteKey(k, on) {
      if (value.has(k) === on) {
        if (!shown) {
          shown = true;
          writeUrl();
        }
        return;
      }
      const next = new Set(value);
      if (on) next.add(k);
      else next.delete(k);
      c.note(next);
    },
    setKey(k, on) {
      c.noteKey(k, on);
      if (!remember) return;
      const saved = readStore()[key];
      writeStored(key, { ...(saved && typeof saved === "object" ? saved : {}), [k]: on });
    },
    // Merge components: a key whose default is known only now (a layer entry
    // registered at runtime). Unless the URL set the value, or the user has
    // saved a choice for this key, it starts at `on`.
    declareKey(k, on) {
      if (!isSet) return;
      if (on) def.add(k);
      else def.delete(k);
      if (fromUrl) return;
      const saved = readStore()[key];
      if (saved && typeof saved === "object" && k in saved) return;
      if (on) value.add(k);
      else value.delete(k);
    },
    // Merge components: a key renamed (an entry that moved into a plugin,
    // huc2 → huc.huc2). Whatever the URL or the store says of the old key
    // goes to the new one, before the new one is declared.
    renameKey(from, to) {
      if (!isSet || from === to) return;
      if (value.has(from)) {
        value.delete(from);
        value.add(to);
      }
      const saved = readStore()[key];
      if (saved && typeof saved === "object" && from in saved) {
        const next = { ...saved };
        if (!(to in next)) next[to] = next[from];
        delete next[from];
        writeStored(key, next);
      }
    },
    // Forget what's saved (the panel layout's Reset).
    clearSaved() {
      writeStored(key, undefined);
    },
    onChange(fn) {
      listeners.add(fn);
    },
  };
  components.set(key, c);
  return c;
}

// Every registered component, in registration order.
export const settingComponents = () => [...components.values()];

export const getSetting = (key) => components.get(key) ?? null;

// fn(component): any component changed.
export function onAnySettingChange(fn) {
  anyListeners.add(fn);
}

// A link to this page with only the given components' current values.
export function shareLink(keys) {
  const u = new URL(window.location.href);
  const sp = new URLSearchParams();
  for (const key of keys) {
    const c = components.get(key);
    if (!c?.url) continue;
    for (const [p, s] of c.linkParams()) sp.set(p, s);
  }
  u.search = tidy(sp);
  u.hash = "";
  return u.href;
}

// The store's own little settings (the Share popover's ticks): plain
// JSON values saved under `key`, never in a URL.
export function storedValue(key, fallback) {
  const v = readStore()[`_${key}`];
  return v === undefined ? fallback : v;
}

export function storeValue(key, v) {
  writeStored(`_${key}`, v);
}
