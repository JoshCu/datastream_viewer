// ====================================================================
// The plugin host (docs/plugins.md). Boots the enabled plugins listed in
// ./index.js, builds their panels and hands each a `ctx`: the per-plugin,
// arbitrated face of the core (layer entries, slots, tracks, style targets,
// files, legends, worker tasks, deck.gl, map listeners, settings and
// services).
//
// Boot (bootPlugins(), from map/init.js once the core is set up):
//   1. the `plugins` setting is resolved (the URL, else saved, else each
//      plugin's `enabled`); `layers=` / `open=` keys in a link imply their
//      plugin for that visit, unsaved;
//   2. every known manifest is imported (they're small; the panel menu
//      lists the plugins that are off too);
//   3. plugins whose `requires` aren't all on are dropped (a warning), the
//      rest sorted so `requires` and `optional` come first (a cycle is an
//      error);
//   4. panels are built from the manifests (title, icon, collapse toggle,
//      `.panel-body` filled from panel.html, panel.css linked), all fetched
//      in parallel, and placed by the panel menu's saved layout;
//   5. setup(ctx) runs for each, in order; what it returns as `service` is
//      what ctx.use(id) / peekPlugin(id) give.
// Layer entries show once the map has loaded (map/layers.js), so no plugin
// waits for the style itself.
//
// Turning a plugin on in the panel menu loads it at once (with what it
// requires). Turning one off hides its panel, entries, tracks, layers and
// the rest, and it's gone at the next reload (with what requires it); there's
// no unloading code at runtime.
// ====================================================================
import PLUGINS from "./index.js";
import { map } from "../state.js";
import { setting, getSetting } from "../ui/settings.js";
import { layerEntry, layerGroup, layersSetting, refreshLayerEntries, removeLayerGroup } from "../map/layers.js";
import { slotLayer, SLOTS } from "../map/basemap-style.js";
import { onSettled } from "../map/settled.js";
import { STYLE_TARGETS, registerStyleTarget } from "../map/mapstyles.js";
import { acceptFiles } from "../ui/files.js";
import { addLegend } from "../ui/legends.js";
import { variableControl } from "../ui/variablecontrol.js";
import { addContextMenuItems } from "../ui/contextmenu.js";
import { capturePointer } from "../map/capture.js";
import { claim, claimant } from "../map/claims.js";
import { setMapCredit } from "../map/credits.js";
import { deckDevice, loadDeck, setDeckLayers, setDeckTooltip } from "../map/deck.js";
import { addClickHandler, ownClicks } from "../map/interactions.js";
import { addHoverSection, refreshOverlayTooltip } from "../ui/overlaytooltip.js";
import {
  addHydrographProvider,
  defineHydrographPlot,
  hydrographTarget,
  onHydrographTarget,
  openHydrograph,
  refreshHydrograph,
} from "../ui/hydrograph.js";
import { addSearchProvider } from "../map/search.js";
import { runTask, showAssembled } from "../data/loader.js";
import { onActiveDatasetChange } from "../data/sources.js";
import { makeCollapsible, setStatus } from "../ui/panels.js";
import { bindSlider } from "../ui/sliders.js";
import { addPanel, setPluginRows } from "../ui/panelsettings.js";
import { onTimeChange } from "../ui/time.js";
import {
  onTimelineChange,
  playheadTime,
  registerTimelineTracks,
  syncTimeline,
  trackMoved,
  trackVisibilityChanged,
} from "../ui/timeline.js";
import { redrawTimeline } from "../ui/timelinedock.js";

const KNOWN = new Map(PLUGINS.map((p, i) => [p.id, { ...p, index: i }]));

// A manifest's file: a URL as given, or a path relative to the plugin's
// folder ("panel.html" → plugins/<id>/panel.html). The relative form also
// holds in the single-file build, where import.meta.url is the page and
// build.sh copies each plugin's files to <id>/ next to it.
const pluginUrl = (id, ref) => (ref instanceof URL ? ref : new URL(`./${id}/${ref}`, import.meta.url));

// ---- The `plugins` component ---------------------------------------------

// plugins=rain,nexrad is exactly those; plugins=+nexrad,-sim is the
// receiver's own set with those changes (for hand-written links).
function decodePlugins(s, base) {
  const tokens = s.split(",").map((t) => t.trim()).filter(Boolean);
  const relative = tokens.length && tokens.every((t) => t.startsWith("+") || t.startsWith("-"));
  if (!relative) return tokens.filter((t) => !t.startsWith("-")).map((t) => t.replace(/^\+/, ""));
  const out = new Set(base);
  for (const t of tokens) {
    if (t.startsWith("+")) out.add(t.slice(1));
    else out.delete(t.slice(1));
  }
  return [...out];
}

const pluginsSetting = setting({
  key: "plugins",
  label: "Plugins",
  merge: "keys",
  default: PLUGINS.filter((p) => p.enabled).map((p) => p.id),
  encode: (ids) => ids.filter((id) => KNOWN.has(id)).join(","),
  decode: decodePlugins,
  summary: (ids) => [...ids].map((id) => records.get(id)?.manifest?.title ?? id).join(", ") || "none",
});

// Plugins a link implies for this visit: the owners of its `layers=` keys
// ("rain.rain") and `open=` panels.
function impliedPlugins() {
  const out = new Set();
  if (layersSetting.fromUrl) {
    for (const k of layersSetting.value) {
      const owner = k.split(".")[0];
      if (k.includes(".") && KNOWN.has(owner)) out.add(owner);
    }
  }
  const open = getSetting("open");
  if (open?.fromUrl) for (const k of open.value) if (KNOWN.has(k)) out.add(k);
  return out;
}

// ---- Records -----------------------------------------------------------

// id -> { id, index, manifest, wanted, active, loaded, failed, panel,
//         service, own }
const records = new Map();
const services = new Map();
const listeners = new Map(); // event name -> Set(fn)

function record(id) {
  if (!records.has(id)) {
    const known = KNOWN.get(id);
    records.set(id, { id, index: known.index, known, manifest: null, wanted: false, active: false, loaded: false });
  }
  return records.get(id);
}

async function importManifest(r) {
  if (r.manifest || r.failed) return r.manifest;
  try {
    const mod = await r.known.load();
    r.manifest = mod.default ?? mod;
    if (r.manifest.id !== r.id) throw new Error(`manifest id "${r.manifest.id}" isn't "${r.id}"`);
  } catch (err) {
    r.failed = err;
    console.error(`Plugin ${r.id}: couldn't load its manifest`, err);
  }
  return r.manifest;
}

const deps = (m, withOptional = true) => [...(m.requires ?? []), ...(withOptional ? m.optional ?? [] : [])];

// Drop the plugins whose `requires` aren't all in `ids`, until none is.
function satisfied(ids) {
  const on = new Set(ids);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of on) {
      const m = records.get(id)?.manifest;
      const missing = !m ? ["its manifest"] : (m.requires ?? []).filter((d) => !on.has(d));
      if (missing.length) {
        console.warn(`Plugin ${id} is off: it requires ${missing.join(", ")}`);
        on.delete(id);
        changed = true;
      }
    }
  }
  return on;
}

// Dependencies first (requires and optional, where present); index.js order
// otherwise. A cycle is an error: its members are left out.
function setupOrder(ids) {
  const out = [];
  const state = new Map(); // id -> "visiting" | "done"
  const visit = (id, path) => {
    if (state.get(id) === "done") return true;
    if (state.get(id) === "visiting") {
      console.error(`Plugin dependency cycle: ${[...path, id].join(" → ")}`);
      return false;
    }
    state.set(id, "visiting");
    for (const d of deps(records.get(id).manifest)) {
      if (ids.has(d) && !visit(d, [...path, id])) {
        state.set(id, "done");
        return false;
      }
    }
    state.set(id, "done");
    out.push(id);
    return true;
  };
  const sorted = [...ids].sort((a, b) => records.get(a).index - records.get(b).index);
  for (const id of sorted) visit(id, []);
  return out;
}

// ---- Panels --------------------------------------------------------------

const COLLAPSE_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9" /></svg>';

async function fetchPanel(m) {
  if (!m.panel) return null;
  const url = pluginUrl(m.id, m.panel);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

function linkCss(m) {
  if (!m.css) return;
  const href = String(pluginUrl(m.id, m.css));
  if (document.querySelector(`link[data-plugin-css="${m.id}"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.dataset.pluginCss = m.id;
  document.head.append(link);
}

// The panel shell (the markup each core panel has in index.html), with the
// plugin's panel.html as its body, placed in the sidebar.
function buildPanel(r, html) {
  const m = r.manifest;
  const panel = document.createElement("div");
  panel.className = "panel collapsed";
  panel.id = `${m.id}Panel`;
  panel.dataset.urlKey = m.id;
  panel.dataset.plugin = m.id;

  const title = document.createElement("h3");
  title.className = "panel-title";
  // The icon is the plugin's own markup (code, not data).
  title.innerHTML = m.icon ?? "";
  title.append(document.createTextNode(m.title));
  const toggle = document.createElement("button");
  toggle.className = "panel-collapse-toggle";
  toggle.setAttribute("aria-label", "Toggle panel");
  toggle.innerHTML = COLLAPSE_ICON;
  title.append(toggle);
  // The panel menu clones the title's first icon.
  if (!m.icon) title.prepend(document.createElementNS("http://www.w3.org/2000/svg", "svg"));

  const body = document.createElement("div");
  body.className = "panel-body";
  body.innerHTML = html;
  panel.append(title, body);

  const container = document.querySelector(".sidebar-content");
  const after = r.known.after && document.getElementById(r.known.after);
  if (after?.parentElement === container) after.after(panel);
  else {
    // After the last panel of a plugin listed before this one, else at the end.
    const before = [...records.values()]
      .filter((o) => o.panel && o.index > r.index)
      .sort((a, b) => a.index - b.index)[0];
    if (before) before.panel.before(panel);
    else container.append(panel);
  }
  makeCollapsible(panel);
  addPanel(panel);
  r.panel = panel;
}

// ---- Map listeners -------------------------------------------------------

// A listener that can be added and removed again: map events (layer-scoped
// or not, "settled" included) and DOM ones.
function mapBinding(type, layerOrFn, maybeFn) {
  const layer = typeof layerOrFn === "string" ? layerOrFn : null;
  const fn = layer ? maybeFn : layerOrFn;
  if (type === "settled") {
    let off = null;
    return { attach: () => (off = onSettled(fn)), detach: () => off?.() };
  }
  return layer
    ? { attach: () => map.on(type, layer, fn), detach: () => map.off(type, layer, fn) }
    : { attach: () => map.on(type, fn), detach: () => map.off(type, fn) };
}

function domBinding(target, type, fn, opts) {
  return {
    attach: () => target.addEventListener(type, fn, opts),
    detach: () => target.removeEventListener(type, fn, opts),
  };
}

// `whileShown`: bindings attached while something shows.
function binder() {
  const binds = [];
  let shown = false;
  const add = (b) => {
    binds.push(b);
    if (shown) b.attach();
    return b;
  };
  return {
    attach() {
      if (shown) return;
      shown = true;
      binds.forEach((b) => b.attach());
    },
    detach() {
      if (!shown) return;
      shown = false;
      binds.forEach((b) => b.detach());
    },
    api: {
      onMap: (type, layerOrFn, fn) => void add(mapBinding(type, layerOrFn, fn)),
      on: (target, type, fn, opts) => void add(domBinding(target, type, fn, opts)),
    },
  };
}

// Now if the style has loaded, else on the first style.load.
function whenStyleReady(fn) {
  if (map.style?._loaded) fn();
  else map.once("style.load", fn);
}

// ---- Plugin layers and sources ---------------------------------------------

// Every plugin layer and source, in the order added, re-added after a style
// change (setStyle drops runtime layers).
const runtime = []; // { kind: "source" | "layer", id, spec, slot, owner }

function addRuntime(item) {
  if (item.kind === "source") {
    if (!map.getSource(item.id)) map.addSource(item.id, item.spec);
    return;
  }
  if (map.getLayer(item.spec.id)) return;
  const before = slotLayer(item.slot);
  map.addLayer(item.spec, map.getLayer(before) ? before : undefined);
}

function readdRuntime() {
  for (const item of runtime.filter((i) => i.kind === "source")) addRuntime(item);
  for (const item of runtime.filter((i) => i.kind === "layer")) addRuntime(item);
}

// Every runtime item with that id: a plugin may name a layer and a source
// alike (usgs's sites), and own.layerIds holds the id once.
function removeRuntime(id) {
  let i;
  while ((i = runtime.findIndex((x) => x.id === id)) >= 0) {
    const [item] = runtime.splice(i, 1);
    if (!map.style?._loaded) continue;
    if (item.kind === "layer") {
      if (map.getLayer(id)) map.removeLayer(id);
    } else if (map.getSource(id)) {
      for (const l of map.getStyle().layers) if (l.source === id) map.removeLayer(l.id);
      map.removeSource(id);
    }
  }
}

// ---- ctx -----------------------------------------------------------------

function storage(id) {
  const k = (key) => `plugin.${id}.${key}`;
  return {
    get(key, fallback = null) {
      try {
        const raw = localStorage.getItem(k(key));
        return raw == null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(k(key), JSON.stringify(value));
      } catch {
        // Storage full or blocked.
      }
    },
    remove(key) {
      try {
        localStorage.removeItem(k(key));
      } catch {
        // Blocked.
      }
    },
  };
}

function panelByKey(key) {
  return document.querySelector(`.panel[data-url-key="${CSS.escape(key)}"]`);
}

function makeCtx(r) {
  const { id } = r;
  const m = r.manifest;
  const own = {
    entries: new Set(),
    styles: new Set(),
    legends: new Set(),
    offs: new Set(), // removers: file acceptors, context menu items
    groups: new Set(), // layer group ids
    layerIds: new Set(),
    bindings: [],
    tracks: [], // the last raw tracks the provider gave
    deck: false,
    controls: new Set(),
    credit: false,
  };
  r.own = own;
  const live = (fn) => (...args) => (r.active ? fn(...args) : undefined);
  const always = (b) => {
    b.attach();
    own.bindings.push(b);
  };

  let groupMade = false;
  // The manifest's `layerGroup` ({ label, order, eye, defaults }, defaults
  // naming entry ids) shapes the plugin's group in the layers menu.
  const pluginGroup = () => {
    const g = m.layerGroup ?? {};
    if (!groupMade)
      layerGroup({
        id,
        label: g.label ?? m.title,
        order: g.order ?? 100 + r.index,
        eye: !!g.eye,
        defaults: g.defaults?.map((k) => `${id}.${k}`) ?? null,
      });
    groupMade = true;
    own.groups.add(id);
    return id;
  };
  const subGroup = (g) => {
    const spec = typeof g === "string" ? { id: g, label: g } : g;
    pluginGroup();
    const gid = `${id}.${spec.id}`;
    layerGroup({ ...spec, id: gid, parent: id, order: spec.order ?? 100 });
    own.groups.add(gid);
    return gid;
  };
  // A style key of this plugin's, or a core one.
  const styleKey = (s) =>
    typeof s !== "string" || s.includes(".") || STYLE_TARGETS.some((t) => t.key === s && !t.owner)
      ? s
      : `${id}.${s}`;

  const declaredTracks = new Set();
  const wrapTrack = (t) => {
    const key = `${id}.${t.key}`;
    // Where its eye is saved: tracks with one switch between them (a row per
    // radar) name the same `saveAs`.
    const saveKey = `${id}.${t.saveAs ?? t.key}`;
    if (t.setVisible && t.visible && !declaredTracks.has(saveKey)) {
      declaredTracks.add(saveKey);
      layersSetting.declareKey(saveKey, true);
      const want = layersSetting.has(saveKey);
      if (t.visible() !== want) {
        // Not from inside the timeline's own sync.
        queueMicrotask(() => {
          if (!r.active) return;
          t.setVisible(want);
          trackVisibilityChanged();
        });
      }
    }
    return {
      ...t,
      key,
      setVisible:
        t.setVisible &&
        ((on) => {
          t.setVisible(on);
          layersSetting.setKey(saveKey, !!on);
        }),
    };
  };

  const ctx = {
    id,
    root: r.panel ?? null,
    body: r.panel?.querySelector(".panel-body") ?? null,
    $: (elId) => document.getElementById(elId),
    get map() {
      return map;
    },
    status: (kind, text) => setStatus(kind, text, id),
    // One of the plugin's files as a URL, relative to its folder: what a DEM
    // worker task module is import()ed from ("worker/handtask.js").
    url: (ref) => pluginUrl(id, ref).href,
    // fn() when the plugin is turned off: whatever it put up by hand (a
    // runtime canvas source, a marker, an element outside its panel).
    onOff: (fn) => void own.offs.add(fn),
    slider: (settings, elId, key, fmt, apply) => bindSlider(settings, elId, key, fmt, apply),
    // Expand a panel (this plugin's by default) so its settings are in view.
    open(key = id) {
      const panel = panelByKey(key);
      if (panel?.classList.contains("collapsed")) panel.querySelector(".panel-title").click();
    },
    isOpen: (key = id) => !!panelByKey(key) && !panelByKey(key).classList.contains("collapsed"),
    credit(credit) {
      own.credit = true;
      setMapCredit(id, credit);
    },
    setting: (spec) => setting(spec),
    storage: storage(id),

    onMap: (type, layerOrFn, fn) => {
      const layer = typeof layerOrFn === "string" ? layerOrFn : null;
      const f = layer ? fn : layerOrFn;
      always(layer ? mapBinding(type, layer, live(f)) : mapBinding(type, live(f)));
    },
    whenStyleReady,
    onDataset: (fn) => onActiveDatasetChange(live(fn)),
    onTimeChange: (fn) => onTimeChange(live(fn)),
    // A host event (ctx.on("catchment-focus", fn)), or a DOM listener for
    // the page's life (ctx.on(document, "keydown", fn)), dropped when the
    // plugin is turned off.
    on(nameOrTarget, fnOrType, maybeFn, opts) {
      if (typeof nameOrTarget !== "string") {
        always(domBinding(nameOrTarget, fnOrType, live(maybeFn), opts));
        return;
      }
      if (!listeners.has(nameOrTarget)) listeners.set(nameOrTarget, new Set());
      listeners.get(nameOrTarget).add(live(fnOrType));
    },
    emit: (name, payload) => emitPluginEvent(name, payload),

    layers: {
      // A row in the layers menu (map/layers.js), keyed "<plugin>.<id>".
      entry(opts) {
        const { id: eid, group, show, hide, style, ...rest } = opts;
        const b = binder();
        const e = layerEntry({
          ...rest,
          key: `${id}.${eid}`,
          panels: () => entryPanels(id),
          group: group ? subGroup(group) : pluginGroup(),
          style: styleKey(style),
          show: () => {
            b.attach();
            return show?.();
          },
          hide: () => {
            b.detach();
            return hide?.();
          },
        });
        e.whileShown = b.api;
        own.entries.add(e);
        const remove = e.remove;
        e.remove = () => {
          own.entries.delete(e);
          remove();
        };
        return e;
      },
      // A MapLibre layer at a slot's depth, now or once the style loads.
      add(spec, slot = "top") {
        if (!SLOTS.includes(slot)) throw new Error(`No slot "${slot}" (${SLOTS.join(", ")})`);
        if (!spec.id.startsWith(id)) console.warn(`Plugin ${id}: layer id ${spec.id} should start with "${id}"`);
        const item = { kind: "layer", id: spec.id, spec, slot, owner: id };
        runtime.push(item);
        own.layerIds.add(spec.id);
        whenStyleReady(() => runtime.includes(item) && addRuntime(item));
      },
      addSource(sid, spec) {
        if (!sid.startsWith(id)) console.warn(`Plugin ${id}: source id ${sid} should start with "${id}"`);
        const item = { kind: "source", id: sid, spec, owner: id };
        runtime.push(item);
        own.layerIds.add(sid);
        whenStyleReady(() => runtime.includes(item) && addRuntime(item));
      },
      remove(lid) {
        own.layerIds.delete(lid);
        removeRuntime(lid);
      },
      // A sub-group made by entry({ group }), with its entries.
      removeGroup(gid) {
        own.groups.delete(`${id}.${gid}`);
        removeLayerGroup(`${id}.${gid}`);
      },
      refresh: refreshLayerEntries,
    },

    time: {
      // Tracks, keyed "<plugin>.<key>"; their visibility is saved in layers=.
      tracks(provider) {
        registerTimelineTracks(() => {
          if (!r.active) return [];
          own.tracks = provider();
          return own.tracks.map(wrapTrack);
        });
      },
      sync: () => syncTimeline(),
      moved: (key, i) => trackMoved(`${id}.${key}`, i),
      now: () => playheadTime(),
      onChange: (fn) => onTimelineChange(live(fn)),
      redraw: () => redrawTimeline(),
      // A track's visibility was changed by the plugin itself.
      visibilityChanged: () => trackVisibilityChanged(),
    },

    style: {
      // Saved as "<plugin>.<key>", listed under the plugin's title.
      target(t) {
        const h = registerStyleTarget({ group: m.title, ...t, key: `${id}.${t.key}`, owner: id });
        own.styles.add(h);
        return h;
      },
    },

    clicks: {
      // The map's left button for this plugin alone until release():
      // { down(p), move(p, dragging), up(p), click(p), cursor } (map/capture.js).
      capture(handlers) {
        const release = capturePointer(handlers);
        own.offs.add(release);
        return release;
      },
      // Clicks on this layer are the plugin's: no reach or catchment panel
      // opens under it (map/interactions.js).
      own(layer) {
        const off = ownClicks(layer);
        own.offs.add(off);
        return off;
      },
      // A click on one of `layers` that the core's reach and gage clicks
      // (priority 90+) didn't take: { layers, priority, enabled, onClick(feature, e) }.
      add(handler) {
        const off = addClickHandler({
          ...handler,
          enabled: () => r.active && (handler.enabled?.() ?? true),
        });
        own.offs.add(off);
        return off;
      },
    },

    hover: {
      // A section of the hover tooltip (ui/overlaytooltip.js): { order,
      // enabled(), rows(point, lngLat) -> { title, rows: [[label, value]] } | null }.
      section(spec) {
        const off = addHoverSection({ ...spec, enabled: () => r.active && spec.enabled() });
        own.offs.add(off);
        return off;
      },
      // Its data changed under a still cursor (the clock moved); `reset`
      // when the outline's feature-state was wiped.
      refresh: (opts) => refreshOverlayTooltip(opts),
    },

    search: {
      // A search provider (map/search.js): { order, prefix?, suggest(text),
      // open?(refresh), clear?() }.
      add(provider) {
        const off = addSearchProvider({ ...provider, suggest: (text) => (r.active ? provider.suggest(text) : []) });
        own.offs.add(off);
        return off;
      },
    },

    contextMenu: {
      // Right-click menu items: items({ point, lngLat, catchment, reach }).
      add({ order = 100, items }) {
        const off = addContextMenuItems({ order, items: (at) => (r.active ? items(at) : []) });
        own.offs.add(off);
        return off;
      },
    },

    runs: {
      // A run assembled by the plugin, in the parsers' shape, onto the map
      // as the active run and into the hydrograph's sources (under the
      // plugin's id, or "<id>.<key>"). `bounds` per variable.
      load(dataset, { label, key, bounds, fitView = false }) {
        return showAssembled(key ? `${id}.${key}` : id, label, dataset, bounds, { fitView });
      },
    },

    hydrograph: {
      // A stacked plot (ui/hydrograph.js): { id, label, units, kind, position, height }.
      definePlot: (spec) => defineHydrographPlot(spec),
      // A provider: { id, order, applies(target), series(target, ctx), section, emptyHint }.
      addProvider(provider) {
        const off = addHydrographProvider({ ...provider, id: `${id}.${provider.id}`, applies: (t) => r.active && (provider.applies?.(t) ?? true) });
        own.offs.add(off);
        return off;
      },
      open: (target) => openHydrograph(target),
      target: () => hydrographTarget(),
      refresh: (opts) => refreshHydrograph(opts),
      onTarget(fn) {
        const off = onHydrographTarget(live(fn));
        own.offs.add(off);
        return off;
      },
    },

    files: {
      accept(spec) {
        const off = acceptFiles({ ...spec, onDrop: live(spec.onDrop) });
        own.offs.add(off);
        return off;
      },
    },

    // The core's variable control (ui/variablecontrol.js), mounted in the
    // plugin's panel; its listeners go when the plugin is turned off.
    ui: {
      variableControl(o) {
        const vc = variableControl(o);
        own.controls.add(vc);
        return vc;
      },
    },

    legends: {
      add(legend) {
        const visible = legend.visible ?? (() => true);
        const h = addLegend(
          Object.defineProperties({}, {
            ...Object.getOwnPropertyDescriptors(legend),
            id: { value: `${id}.${legend.id}`, enumerable: true },
            visible: { value: () => r.active && visible(), enumerable: true },
          }),
        );
        own.legends.add(h);
        return h;
      },
    },

    deck: {
      setLayers(layers, props) {
        own.deck = true;
        setDeckLayers(id, layers, props);
      },
      device(props) {
        own.deck = true;
        return deckDevice(id, props);
      },
      setTooltip: (fn) => setDeckTooltip(id, fn),
      // deck.gl's classes (map/deck.js), loaded on first use.
      load: () => loadDeck(),
    },

    worker: {
      // A task in the shared parse pool, from the manifest's workerTasks.
      run(task, message = {}, transfer = []) {
        const ref = m.workerTasks?.[task];
        if (!ref) return Promise.reject(new Error(`Plugin ${id} has no worker task ${task}`));
        return runTask({ ...message, type: "plugin", module: String(pluginUrl(id, ref)), task }, transfer);
      },
    },

    // A control on the map: an element or a MapLibre IControl.
    mapControl(control, position = "top-right") {
      const c = control.onAdd ? control : { onAdd: () => control, onRemove: () => control.remove() };
      map.addControl(c, position);
      return c;
    },

    // A reach network's paint and feature-state for this plugin alone
    // (map/claims.js): the current holder is revoked first. Turning the
    // plugin off revokes its own claim.
    claim(resource, { onRevoke } = {}) {
      const release = claim(resource, id, { onRevoke });
      const off = () => {
        if (claimant(resource) !== id) return;
        release();
        onRevoke?.();
      };
      own.offs.add(off);
      return () => {
        own.offs.delete(off);
        release();
      };
    },

    use(other) {
      if (!deps(m).includes(other)) throw new Error(`Plugin ${id} uses ${other} without listing it in requires/optional`);
      return peekPlugin(other);
    },
    // Plugins turned on or off: an optional dependency's service comes and
    // goes with it.
    onPlugins(fn) {
      own.offs.add(onPluginsChange(fn));
    },
  };
  return ctx;
}

// ---- Loading and turning off ------------------------------------------------

async function loadPlugins(ids) {
  const order = setupOrder(new Set(ids)).filter((id) => !records.get(id).loaded);
  const html = await Promise.all(
    order.map((id) =>
      fetchPanel(records.get(id).manifest).catch((err) => {
        console.error(`Plugin ${id}: couldn't load its panel`, err);
        return "";
      }),
    ),
  );
  order.forEach((id, i) => {
    const r = records.get(id);
    linkCss(r.manifest);
    if (r.manifest.panel) buildPanel(r, html[i]);
  });
  for (const id of order) {
    const r = records.get(id);
    r.loaded = true;
    r.active = true;
    try {
      const mod = await r.manifest.setup();
      const out = await (mod.default ?? mod)(makeCtx(r));
      if (out?.service) services.set(id, out.service);
    } catch (err) {
      r.failed = err;
      console.error(`Plugin ${id}: setup failed`, err);
    }
  }
  syncTimeline();
  refreshLayerEntries();
  pluginsChanged();
}

// Hide everything a plugin put up. It stays loaded until the next reload.
function deactivate(r) {
  if (!r.active) return;
  const own = r.own;
  if (own) {
    for (const t of own.tracks) if (t.setVisible && t.visible?.()) t.setVisible(false);
  }
  r.active = false;
  // Out of the sidebar; the panel menu lists it as a plugin row.
  r.panel?.remove();
  if (!own) return;
  // An entry's hide() is the plugin's code and may trip over its removed
  // panel: that mustn't leave the rest up.
  const each = (items, fn) => {
    for (const x of [...items]) {
      try {
        fn(x);
      } catch (err) {
        console.error(`Plugin ${r.id}: turning off`, err);
      }
    }
  };
  each(own.entries, (e) => e.remove());
  each([...own.groups].reverse(), removeLayerGroup);
  each(own.styles, (h) => h.remove());
  each(own.legends, (h) => h.remove());
  each(own.offs, (off) => off());
  each(own.layerIds, removeRuntime);
  each(own.bindings, (b) => b.detach());
  each(own.controls, (vc) => vc.destroy());
  if (own.deck) setDeckLayers(r.id, []);
  if (own.credit) setMapCredit(r.id, null);
  syncTimeline();
  refreshLayerEntries();
  pluginsChanged();
}

// ids that require `id`, directly or not.
function dependents(id) {
  const out = new Set();
  let added = true;
  while (added) {
    added = false;
    for (const r of records.values()) {
      if (out.has(r.id) || !r.manifest) continue;
      if ((r.manifest.requires ?? []).some((d) => d === id || out.has(d))) {
        out.add(r.id);
        added = true;
      }
    }
  }
  return out;
}

// ids `id` requires, directly or not, and itself.
function requirements(id, out = new Set()) {
  if (out.has(id)) return out;
  out.add(id);
  for (const d of records.get(id)?.manifest?.requires ?? []) if (KNOWN.has(d)) requirements(d, out);
  return out;
}

// The panel menu's switch: an app change to `plugins`, saved per plugin.
async function setEnabled(id, on) {
  if (on) {
    const ids = requirements(id);
    for (const d of ids) {
      pluginsSetting.setKey(d, true);
      records.get(d).wanted = true;
    }
    await Promise.all([...ids].map((d) => importManifest(records.get(d))));
    const fresh = [...satisfied(ids)].filter((d) => !records.get(d).loaded);
    await loadPlugins(fresh);
  } else {
    for (const d of [id, ...dependents(id)]) {
      pluginsSetting.setKey(d, false);
      const r = records.get(d);
      r.wanted = false;
      deactivate(r);
    }
  }
}

// The panels a plugin's layer entries belong to (map/layers.js hides them
// while all of these are): its own, and those of the plugins on that
// require it, which drive its layers (erosion shows flow's particles).
// None if it has no panel, so it's always listed.
function entryPanels(id) {
  const own = records.get(id)?.panel;
  if (!own) return [];
  const ids = [own.id];
  for (const r of records.values()) {
    if (r.active && r.panel && r.manifest?.requires?.includes(id)) ids.push(r.panel.id);
  }
  return ids;
}

function pluginRows() {
  return [...records.values()]
    .filter((r) => r.manifest)
    .sort((a, b) => a.index - b.index)
    .map((r) => ({
      id: r.id,
      title: r.manifest.title,
      icon: r.manifest.icon,
      description: r.manifest.description,
      enabled: r.wanted,
      loaded: r.loaded,
      active: !!r.active,
      panelId: r.panel && r.active ? r.panel.id : null,
    }));
}

// ---- Public --------------------------------------------------------------

// A plugin's service, or null if it isn't on (the core must always have a
// fallback).
export const peekPlugin = (id) => (records.get(id)?.active ? services.get(id) ?? null : null);

export const pluginEnabled = (id) => !!records.get(id)?.active;

// fn() after plugins turn on or off, so a core consumer of a service
// (peekPlugin) can subscribe to the new one or fall back.
const pluginListeners = new Set();
export function onPluginsChange(fn) {
  pluginListeners.add(fn);
  return () => pluginListeners.delete(fn);
}
function pluginsChanged() {
  for (const fn of pluginListeners) {
    try {
      fn();
    } catch (err) {
      console.error("Plugin change listener failed", err);
    }
  }
}

// A host event (catchment-focus, …) to every plugin listening.
export function emitPluginEvent(name, payload) {
  for (const fn of listeners.get(name) ?? []) fn(payload);
}

export async function bootPlugins() {
  map.on("style.load", readdRuntime);
  const implied = impliedPlugins();
  const wanted = new Set([...pluginsSetting.value, ...implied].filter((id) => KNOWN.has(id)));
  for (const p of PLUGINS) record(p.id).wanted = wanted.has(p.id);
  await Promise.all([...records.values()].map(importManifest));
  setPluginRows({ list: pluginRows, setEnabled });
  await loadPlugins(satisfied(wanted));
}
