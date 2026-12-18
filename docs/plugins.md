# Writing a plugin

Each optional mode of the viewer (NWM forecasts, rainfall, forcings, USGS
sites, HUC boundaries, flood mapping, flow particles, NEXRAD, the live sim,
…) is a **plugin**: a folder under `src/plugins/<id>/` that the host loads at
boot and hands a `ctx` object. This document is the contract between a
plugin and the host (`src/plugins/host.js`). Open work on the plugin system
itself is in [plugin_todo.md](plugin_todo.md).

Plugins live in this repo and are trusted: there's no sandbox and no
versioned API. There's no build step either: plugins are plain ES modules
served over HTTP, like the rest of the app.

## Rules

- **A plugin never imports another plugin.** Cross-plugin features go
  through [services](#services) or core libraries.
- **The core never imports a plugin.** Where the core needs a plugin's data
  it asks for its service with `peekPlugin(id)` and always has a fallback.
- A plugin may import anything in `src/` outside `src/plugins/`, and its own
  folder.
- **Worker-side modules** (a plugin's `worker/` folder, DEM task modules)
  stay pure: no DOM, no map, no `state.js`. They may import `src/config.js`,
  `src/data/workers/**`, the DEM worker's modules, `src/vendor/` and their
  own plugin's worker-side files.
- The plugin's own `state.js` and `constants.js` are leaves (import
  nothing), as `src/state.js` and `src/config.js` are for the core.
- **Ids are namespaced.** Element ids, MapLibre layer and source ids, and
  CSS classes start with the plugin id (`rain…`, `nexrad-…`). Layer entries,
  tracks, style targets, legends and hydrograph providers are prefixed by
  the host (`<id>.<key>`).

`node scripts/check-imports.js` checks the import rules.

## Folder layout

```
src/plugins/
  host.js              the plugin host
  index.js             the list of known plugins, in sidebar order
  <id>/
    index.js           the manifest (default export); keep it small
    plugin.js          default export setup(ctx)
    panel.html         the panel body's markup (optional)
    panel.css          the panel's styles (optional)
    constants.js       the plugin's own constants (optional, a leaf)
    state.js           the plugin's settings object (optional, a leaf)
    worker/…           worker tasks (pure; see Workers)
```

## Registering a plugin

Add a line to `src/plugins/index.js`:

```js
{ id: "rain", load: () => import("./rain/index.js"), enabled: true, after: "nwmPanel" },
```

- `enabled`: whether the plugin is on for someone who has never chosen.
- `after`: the id of the sidebar panel its panel goes after (default: after
  the last plugin listed before it, else the end).

The ids are known before any manifest loads, so the `plugins` setting can be
resolved at boot.

If the plugin has worker tasks or other files fetched by URL, the
single-file build (`build.sh`) copies each plugin's `panel.html`,
`panel.css` and `worker/*.js` to `dist/<id>/`. A worker of its own made with
`new Worker(new URL(...))` needs a line there, by name.

## The manifest

```js
// src/plugins/rain/index.js
export default {
  id: "rain",                // must match index.js
  title: "Rainfall",         // the panel title and the panel menu row
  description: "MRMS, IMERG and CHIRPS rainfall from dynamical.org",  // the panel menu
  icon: `<svg …>…</svg>`,    // the panel title and the panel menu (markup, not data)
  requires: [],              // plugin ids that must be on; set up first
  optional: [],              // used if on; set up first if present
  panel: "panel.html",       // relative to the plugin's folder; omit for no panel
  css: "panel.css",          // optional
  setup: () => import("./plugin.js"),   // module whose default is setup(ctx)
  workerTasks: { meta: "worker/rain.js", tile: "worker/rain.js" },  // optional
  layerGroup: { label: "Rainfall", order: 20, eye: false, defaults: [] },  // optional
};
```

Paths are relative to the plugin's folder (a `URL` object is taken as is).
`layerGroup` shapes the plugin's group in the layers menu: its heading,
position, whether its header has an eye that hides every entry and restores
the same set, and which entries (by id) that eye shows when none were on.

## Lifecycle

### Boot

`bootPlugins()` runs last in `map/init.js`'s `init()`, once the core is set
up:

1. The `plugins` setting resolves (URL, else saved, else each plugin's
   `enabled`). `layers=` keys and `open=` panels in a link imply their plugin
   for that visit, without saving it.
2. Every known manifest is imported (the panel menu lists the plugins that
   are off too).
3. Plugins whose `requires` aren't all on are dropped, with a console
   warning. The rest are ordered so `requires` and `optional` come first; a
   cycle is an error.
4. Each panel is built: a `.panel` with id `<id>Panel` and
   `data-url-key="<id>"`, a title with the icon and a collapse toggle, and a
   `.panel-body` filled from `panel.html`. `panel.css` is linked. The panel
   menu places it by the saved layout.
5. `setup(ctx)` runs for each plugin, in order. It registers what the plugin
   draws and provides, binds the panel, and may return a service:

```js
export default function setup(ctx) {
  const entry = ctx.layers.entry({ id: "marker", label: "Marker", show, hide });
  ctx.contextMenu.add({ order: 100, items: ({ lngLat }) => [{ label: "Here", action: () => go(lngLat) }] });
  return { service: { go } };     // what ctx.use("<id>") / peekPlugin("<id>") give
}
```

`setup` may be async. Layer entries show once the map has loaded, so a
plugin needn't wait for the style itself.

### Turning a plugin on or off

The sidebar header's panel menu lists every plugin with an enabled switch.

- **On** loads it straight away, with whatever it requires.
- **Off** hides everything the host knows the plugin put up: its panel,
  layer entries and groups, tracks, MapLibre layers and sources, style
  targets, legends, click handlers and captures, hover sections, search
  providers, context menu items, hydrograph providers, file acceptors, deck
  layers, credit, variable controls, claims and `ctx.on` / `ctx.onMap`
  listeners. Plugins that require it go off too.
- There's **no unloading**: the code stays loaded until the next page load.
  Anything the plugin put up by hand (a marker, a runtime canvas source, an
  element outside its panel) must be taken down in a `ctx.onOff(fn)`.
- Every callback the host wraps is inert once the plugin is off, so a late
  reply from a worker can't draw anything.

### Panels are settings only

Opening or collapsing a panel starts or stops nothing. What's drawn
is controlled from the **layers menu** (things without a time axis) and the
**timeline** (things with one), each row with its own eye. A panel holds the
settings and the load buttons. Two exceptions: a tool that holds the
map's clicks (an annotation or brush tool) may release them when its panel
collapses, and opening a panel by its title shows the entries marked
`withPanel` (below), which a collapse within 5 s hides again.

## The `ctx` object

### Basics

| Member | What it is |
|---|---|
| `ctx.id` | the plugin id |
| `ctx.root`, `ctx.body` | the panel element and its `.panel-body` (null without a panel) |
| `ctx.$(id)` | `document.getElementById` (element ids are global and prefixed with the plugin id) |
| `ctx.map` | the MapLibre map |
| `ctx.status(kind, text)` | the panel's status line: `#<id>StatusDot` / `#<id>StatusText` |
| `ctx.url(ref)` | one of the plugin's files as an absolute URL (a DEM task module) |
| `ctx.onOff(fn)` | cleanup to run when the plugin is turned off |
| `ctx.slider(settings, elId, key, fmt, apply)` | bind a range input to a settings object (`ui/sliders.js`); sliders bound to the same key in other panels stay in step |
| `ctx.open(key?)`, `ctx.isOpen(key?)` | expand a panel (this plugin's by default) / ask whether it's open |
| `ctx.credit(credit \| null)` | the map's attribution while the plugin's data shows (`map/credits.js`) |
| `ctx.setting(spec)` | a settings component (see [Settings and links](#settings-and-links)) |
| `ctx.storage` | `get(key, fallback)`, `set(key, value)`, `remove(key)`: JSON in localStorage under `plugin.<id>.<key>`, for things that never go in a link |
| `ctx.mapControl(el \| IControl, position)` | a control on the map (bottom-left is the layers menu's) |

### Events and listeners

```js
ctx.onMap("moveend", fn);              // a map event, for the plugin's life
ctx.onMap("click", LAYER_ID, fn);      // layer-scoped
ctx.onMap("settled", fn);              // the camera stopped moving (map/settled.js)
ctx.whenStyleReady(fn);                // now if the style has loaded, else on style.load
ctx.onDataset(fn);                     // the active run changed: fn({ data, fitView })
ctx.onTimeChange(fn);                  // the run's timestep changed
ctx.on(document, "keydown", fn, opts); // a DOM listener, for the plugin's life
ctx.on("catchment-focus", fn);         // a host event: search framed a catchment ({ id, lngLat })
ctx.emit(name, payload);               // send a host event to every plugin listening
ctx.onPlugins(fn);                     // plugins were turned on or off
```

All of these are dropped when the plugin is turned off. Use `settled`
rather than `idle` for anything that requeries the view: plain `idle` also
fires after every feature-state write, so a painter listening to it loops.

`onFlowUnitsChange` (`units.js`) and `onActiveDatasetChange`
(`data/sources.js`) are plain core imports too.

### Map layers and slots

These are MapLibre layers and sources. They're not the same as layer
*entries*: one entry can drive several layers.

```js
ctx.layers.addSource("rain-cells", { type: "canvas", … });
ctx.layers.add({ id: "rain-cells", type: "raster", source: "rain-cells", … }, "under-rivers");
ctx.layers.remove("rain-cells");      // a layer, or a source with its layers
```

A plugin can't name a core layer as `beforeId`, so the style has **slot
layers**: empty `background` layers marking a depth (`SLOTS` in
`map/basemap-style.js`). `add(spec, slot)` puts a layer just under its slot.

| Slot | Depth | Used by |
|---|---|---|
| `dem` | start of the hydrofabric layers | flood's water level and flood map |
| `under-rivers` | under the reach networks | forcing fill, rain cells, HUC fills, GeoPackage tables |
| `over-catchments` | over the catchment outlines | selection and hover outlines |
| `boundaries` | above catchments, below gages | HUC lines and search outlines |
| `points` | below the run's gages | USGS sites and density, NEXRAD stations |
| `point-labels` | below the search marker | USGS site labels |
| `top` | the end (default) | brush footprints, export box, debug overlays |

- Layers and sources added this way are **re-added from their spec after
  every style change**. Paint set at runtime (`setPaintProperty`) isn't, so
  set it again on `style.load` or through a style target's `apply`.
- Calls before the style has loaded are queued.
- **Feature-state on a core source** (`divides`, the reach networks) is
  shared. Paint under your own key (rain uses `rain` on `divides`, TWI `twi`, forcings
  `value`), and see [Exclusive resources](#exclusive-resources-ctxclaim) for
  the reach networks.

### deck.gl

```js
const deck = await ctx.deck.load();          // deck.gl's classes, loaded on first use
ctx.deck.setLayers([new deck.PointCloudLayer({ … })], props);
const device = ctx.deck.device(props);       // for a plugin writing its own GPU buffers
ctx.deck.setTooltip((info) => …);
```

Each plugin gets its own `MapboxOverlay` (`map/deck.js`), because an overlay
redraws all of its layers when one changes. It runs on WebGPU where
available, WebGL2 otherwise.

### Workers

Heavy one-shot work runs as a **task** in the shared parse pool:

```js
// manifest
workerTasks: { tile: "worker/rain.js" },

// main thread
const result = await ctx.worker.run("tile", { url, ranges }, transfer);

// worker/rain.js
export async function tile(msg, { lib }) {
  const { zarr } = await lib("icechunk");   // lazy CDN loaders
  return { values: new Float32Array(…) };
}
```

- The worker `import()`s the module once per URL and calls the export named
  after the task with the message and `{ lib }`.
- `lib(name)` gives a lazily loaded library: `jsfive`, `hyparquet`,
  `parquetWasm`, `zstd`, `icechunk` (icechunk-js + zarrita), `gpkg` (sql.js +
  proj4). Add a loader to `LIBS` in `data/workers/parse.worker.js` for a new
  one.
- Typed arrays and ArrayBuffers in the result, up to a few levels into plain
  objects and arrays, are **transferred**, not copied.
- The core worker libraries are importable from a task: `data/workers/hdf5.js`
  (range-read HDF5), `data/workers/ranges.js` (`planRuns`, the byte-range
  merge cost model), `data/workers/nwm.js`.

**DEM tasks.** Anything over DEM mosaics (routing, HAND) runs in a DEM worker
of the plugin's own: `newDemWorker()` from `dem/worker.js`, sent a
`{ type: "task", module: ctx.url("worker/mytask.js"), task, … }` request. The
task gets `fn(req, dem)` with `dem.mosaic()`, `rowMetres()`, `stale()` and
`reply()`. The protocol is at the top of `dem/dem.worker.js`; see
`plugins/flood/` and `plugins/flow/`.

**A worker of its own.** A plugin with long-lived worker state (the sim owns
a wasm network) makes its own with
`new Worker(new URL("./x.worker.js", import.meta.url), { type: "module" })`,
and adds it to `build.sh`.

## Layer entries (`ctx.layers.entry`)

Everything drawn without a time axis is a row in the layers menu at the
map's bottom left, with an eye.

```js
const particles = ctx.layers.entry({
  id: "particles",              // key "<plugin>.<id>" in layers=
  label: "Particles",
  group: undefined,             // a sub-group: "name" or { id, label, order, eye, visible, toggle }
  default: false,               // visible on a first visit
  show() {},                    // start drawing (may be async)
  hide() {},                    // stop drawing and release what show() took
  available: () => true,        // false greys the row out…
  hint: "",                     // …with this as its tooltip ("Load a run first")
  style: undefined,             // a style target key or an inline target: the row's gear
  persist: true,                // false: not in layers= and not saved (session data)
  legacyKey: undefined,         // an older key whose saved / linked value moves here
  withPanel: false,             // true / () => bool: opening the panel shows it
});

particles.visible;
particles.set(true);            // a change made by code: in the URL, not saved
particles.toggle();             // the user's change: saved, this key only
particles.setByUser(on);
particles.onChange(fn);
particles.whileShown.onMap("idle", fn);          // attached on show, detached on hide
particles.whileShown.on(document, "keydown", fn);
particles.remove();             // a dynamic entry going away
```

- `show` / `hide` run once the map has loaded, then on every change.
  Everything `show` turns on, `hide` must turn off.
- Code that shows a layer as a side effect (a load turning its network on)
  uses `set`, never `toggle` / `setByUser`, so the user's saved layers
  aren't touched.
- `ctx.layers.removeGroup(id)` drops a sub-group with its entries (a
  GeoPackage removed). `ctx.layers.refresh()` redraws the menu after
  something an entry's `available()` reads has changed.
- An **entry is not a track**: time-series data is shown and hidden from its
  timeline row, never from this menu.
- A plugin's entries belong to its panel (and the panels of the plugins on
  that require it): while every one of those is hidden in the panel
  settings menu, the entries aren't listed and aren't drawn. `visible` reads
  false then (`chosen` keeps the entry's own state), `hide` has run, and
  showing the panel runs `show` again. A plugin without a panel is always
  listed.
- `withPanel` marks the entry the panel is about. Opening the plugin's own
  panel by its title `set`s it on (not saved) if it's hidden and
  `available()`; collapsing the panel within 5 s (`PANEL_LAYER_UNDO_MS` in
  `ui/panels.js`) hides it again, with any entry its showing turned on (the
  water level's terrain), unless it was hidden or set by the user meanwhile. A function
  is asked at each opening (flood: the current mode's entry; HUC: levels 2/4/8
  only while no level is on).

## Timeline tracks (`ctx.time`)

Anything with a clock is a **track** on the timeline docked under the map:
one playhead (epoch ms) and one transport for every layer. Each layer keeps
its own clock; a following track goes to its step nearest the playhead.

```js
ctx.time.tracks(() => loaded ? [{
  key: "rain",                  // "<plugin>.<key>"; its eye is saved in layers=
  label: "Rain", detail: "MRMS · 2024-05-01 → 05-07",
  color: TIMELINE_COLORS.rain,
  times,                        // ascending epoch ms (or seconds with relative: true)
  relative: false,
  index: () => timeIndex,       // the step on show (-1: none)
  seek: (i) => setRainTimeIndex(i),   // follows the playhead…
  // pick: (i) => load(i),      // …or only moves when a step is clicked (NEXRAD)
  visible: () => shown,         // with setVisible, the row's eye
  setVisible: (on) => show(on),
  saveAs: undefined,            // several tracks sharing one saved eye ("radars")
  wave: () => ({ values, min, max }),  // drawn in the clip (optional)
}] : []);

ctx.time.sync();                // the tracks changed (loaded, cleared)
ctx.time.moved("rain", i);      // the plugin's own clock moved: the playhead follows
ctx.time.now();                 // the playhead (epoch ms)
ctx.time.onChange(fn);          // the playhead or the set of tracks changed
ctx.time.redraw();              // a wave changed
ctx.time.visibilityChanged();   // the plugin showed or hid a track itself
```

- The provider is re-called on every sync. Return nothing while there's
  nothing loaded; the dock hides when no track has anything.
- **Own clock.** Keep one function that seeks the plugin's layer (the
  track's `seek`) and call `ctx.time.moved` from it when the seek came from
  elsewhere (the hydrograph, a panel slider).
- Play and step go to the next step of *any* following track, so the finest
  layer sets the pace. A layer the playhead has left holds its nearest step.
- Loading a layer outside the playhead pulls the playhead to its start.
- Data hidden by its eye should stay queryable where the core depends on it:
  forcings and rain hide by **opacity**, not `visibility`, because the
  catchment fill must stay rendered for clicks and viewport queries.

## Style targets (`ctx.style`)

The user's colour / width / opacity choices for a layer. Targets are listed
in the Map Styles panel under the plugin's title, and a layer entry naming
one gets a gear that opens it alone in the style window.

```js
ctx.style.target({
  key: "huc8",                  // saved as "<plugin>.<key>"
  label: "HUC8 · Subbasin",
  hint: undefined,
  props: {
    color:   { type: "color", label: "Colour", def: "#9a7cff" },
    width:   { type: "range", label: "Width", def: 1.5, min: 0.25, max: 8, step: 0.25 },
    opacity: { type: "range", label: "Opacity", def: 0.85, min: 0, max: 1, step: 0.05 },
  },
  apply(values) {},             // paint them; must be safe to call again after a style load
  session: false,               // true: never saved (a local file's layers)
  legacy: undefined,            // an older key whose saved values move here
  layers: ["huc.huc8-line"],    // map layer ids (or () => ids): the advanced editor
});                             // returns { remove() }
```

- A target naming its `layers` gets an **advanced** section: those layers
  as style-spec JSON, editable (any paint / layout property, the filter,
  the zoom range; not `visibility`, which is the entry's). What the user
  changes is kept as overrides (`values.advanced`, which `apply` should
  ignore), applied after `apply` and saved with the target; Reset drops them.

- Values are saved as differences from the defaults, so a changed default
  still reaches everyone who didn't touch that control. Registering a target
  applies its saved values, and they're re-applied after every style load.
- Styles are personal: they're only in a link when the user ticks Map
  styles in the Share popover.
- **Colour map, scale and range are not style targets.** They're part of
  reading the data and stay in the data's panel (the variable control).
- Styling a layer something else repaints must compose: the target sets a
  modifier and the painter's writes go through it (see `setFlowpathPaint`
  in `map/flowpathstyle.js`).

## Settings and links

Every link-able or remembered piece of state is a **component** of the
settings store (`ui/settings.js`).

```js
const choice = ctx.setting({
  key: "rain",                  // the query parameter
  label: "Rainfall",            // the Share popover's row
  default: null,
  encode: (v) => `${v.product}/${v.variable}`,  // omit for plain strings
  decode: (s) => { … },         // throw or return undefined if malformed
  summary: (v) => "MRMS · …",   // the Share popover's summary
  remember: true,               // save the user's changes (default true)
  merge: undefined,             // "keys": a Set saved per key
  mirror: true,                 // false: kept out of the address bar unless a link brought it
  url: true,                    // false: never in a URL
  share: true,                  // false: not in the Share popover
});

choice.value;
choice.set(v);                  // the user's change: URL, and saved if remember
choice.note(v);                 // a change made by code: URL only
choice.onChange(fn);
```

- A value starts from the URL if it has the parameter (and it decodes),
  else what's saved, else the default. A bad value is warned about and
  ignored; a bad link never blocks the page.
- **Opening a link saves nothing.** Only the user's own changes are saved,
  and only the component they changed.
- A component reaches the address bar once it has changed or if it came in
  the URL, so a plain visit's URL stays plain.
- Decide per plugin what's worth sharing. A component that would start a big
  download should fill the panel, not load: the user presses Load, through
  the plugin's usual size confirm.
- Plain settings objects in the plugin's `state.js` are fine for everything
  that needn't survive a link or a reload. Keep appearance settings grouped
  there, so they can become style targets.

The core components a plugin interacts with: `plugins` (which are on:
`plugins=a,b` is exactly those, `plugins=+a,-b` edits the receiver's set),
`layers` (visible entries and tracks, `<id>.<key>`), `open` (expanded
panels), `map`, `s3`, `units`, `run`, `styles`, `panels`.

## Extension points

### Clicks (`ctx.clicks`)

```js
// A click on one of your layers that the core's reach (100) and gage (90)
// clicks didn't take; highest priority first.
ctx.clicks.add({ layers: ["forcing-divides"], priority: 10, enabled: () => hasSource(), onClick(feature, e) {} });

// Clicks on this layer are yours alone: no reach or catchment panel opens under it.
ctx.clicks.own("nexrad-sites");

// The map's left button for you alone until release(): a tool or a brush.
const release = ctx.clicks.capture({
  down(p), move(p, dragging), up(p), click(p),   // all optional; p = { x, y, lngLat, originalEvent }
  cursor: "crosshair",
  touch: false,                 // true: one-finger drags too; a second finger is left to pinch-zoom
});
```

A capture is taken in the capture phase on the map container, so nothing
pans or clicks through it. The most recent capture wins; `release()` hands
the pointer back. The wheel and right-drag still zoom and rotate.

### Hover tooltip (`ctx.hover`)

```js
ctx.hover.section({
  order: 20,
  enabled: () => track.visible(),    // shows while its data shows
  rows: (point, lngLat) => ({ title: "Rain", rows: [["MRMS", "3.2 mm/h"]], outline: { divide: id } }) ?? null,
});
ctx.hover.refresh({ reset });        // data changed under a still cursor
```

`outline` is a catchment (`{ divide: id }`) or a ring (`{ key, ring }`),
drawn by the core. The tooltip sits below-left of the cursor.

### Right-click menu (`ctx.contextMenu`)

```js
ctx.contextMenu.add({ order: 100, items: ({ point, lngLat, catchment, reach }) => [{ label: "Winds aloft here", action() {} }] });
```

The core's items are orders 10–30. `catchment` and `reach` are computed once
per click (the reach on the active run's network).

### Search (`ctx.search`)

```js
ctx.search.add({
  order: 20,
  prefix: (text) => /^huc\d*\b/i.test(text),   // optional: a query that's yours alone
  open(refresh) {},             // the box opened: load an index, then refresh()
  suggest: async (text) => [{ text, sub, title, color, className, dotClass, run(search) {} }],
  clear() {},                   // another search started: drop your marks
});
```

`run(search)` gets `setText`, `setStatus`, `begin`, `frame(bounds)`,
`points(lonLats)` and `gage(id)`. The core's own rows are ordered around
providers: catchment 0, the top river group 10, providers 20+, other groups
and sites 30, direct lookups 40. Fuzzy name matching is shared in
`data/namematch.js`.

### Hydrograph (`ctx.hydrograph`)

The hydrograph is one dock showing one place (a **target**) as a stack of
plots on one time axis. `"main"` is the run variable's plot, with skill
scores and A/B compare. Plugins add plots and **providers** of series.

```js
ctx.hydrograph.definePlot({ id: "rain", label: "Rain", units: "mm/h", kind: "area", position: "above", height: 0.24 });

ctx.hydrograph.addProvider({
  id: "mrms",                   // prefixed "<plugin>.<id>"
  order: 30,
  applies: (target) => true,
  emptyHint: "Load a window to see rain here",
  section: { title: "Rainfall", build(el, target, api) {} },  // load controls in the side panel
  series(target, { variable, window, status, current }) {
    return [{ plot: "rain", key: "rain:mrms", label: "MRMS", times, values, color, kind, units, dashed, reference: false }];
  },
});

ctx.hydrograph.open(target);    // open the dock on a target
ctx.hydrograph.target();        // the open one
ctx.hydrograph.refresh({ fit, sections });   // series or sections changed
ctx.hydrograph.onTarget(fn);
```

- **Target**: `{ reachId, reaches, catId, site, lonLat, from }`. `reaches`
  is the network (`"hydrofabric"`, `"nwm"`, `"grid"`); ids collide across
  networks, so check it. `catId` is the hydrofabric catchment. A catchment
  click gives `from: "catchment"`.
- **`series`** may return a promise; what's synchronous draws at once, a
  promise's series are added when they land if the target is still open
  (`current()`). `window()` is the span of the series of providers ordered
  before this one. Values are `Float32Array` or arrays, `NaN` for gaps.
  A bandwidth-heavy provider returns nothing until its section's Load
  button has run.
- **Section `api`**: `update({ fit })`, `status(text)`, `window()`,
  `variable()`, `point()` (a promise of the target's lon/lat), and
  `current(target)`. Section builders are in `ui/hydrosection.js`. A section
  is rebuilt for a new target and kept otherwise.
- **Plots** are shared by name: defining an existing id returns it, a
  different `units` is an error. Every new plot declares its units. A series
  in a second unit gets a right-hand axis.
- **Metrics**: series on `"main"` take part in scoring; `reference: true`
  marks an observation scored against (USGS). Other plots get no metrics.

### Run sources (`ctx.runs`)

A plugin that assembles a run (NWM) puts it on the map the way the S3
browser does:

```js
await ctx.runs.load(dataset, { label, key, bounds, fitView });
```

`dataset` has the parsers' shape (`time`, `timeAbsolute`, `nTimes`,
`featureIds`, `matrices`, `index`, `reaches`; see the data model in
`CLAUDE.md`). It then behaves like any run: the Run panel, its timeline
track, the hydrograph, gages, the flood map, diffs.

### Exclusive resources (`ctx.claim`)

One owner at a time paints a reach network's feature-state:

```js
const release = ctx.claim("flowpaths", { onRevoke() { stop(); } });
```

Claiming revokes the current holder first, synchronously (a loaded run's
revoke clears it). A loaded run claims its network as `"run"`. Ask
`claimant("flowpaths")` (`map/claims.js`) who holds it. Turning the plugin
off revokes its claim.

### File drops (`ctx.files`)

```js
ctx.files.accept({ match: (file) => /\.gpkg$/i.test(file.name), priority: 10, onDrop(files) {} });
```

Files dropped anywhere on the window go to the highest-priority acceptor
that matches, even when dropped on a panel's drop zone.

### Legends (`ctx.legends`)

```js
ctx.legends.add({ id, title, min, max, colors, labels, stepped, visible: () => bool, style });
```

Fields may be getters. Every visible legend is drawn by Export (and the
map key). `style` names a style target for the edit pencil; `stepped: true`
marks bins (one colour each), drawn as solid blocks rather than a ramp.

### Variable control (`ctx.ui.variableControl`)

The variable buttons, scale, colour range, colour map, flow units, legend
and statistics the Run panel uses, for embedding in a plugin's panel. It's a
component, instantiated once per owner: it renders the controls and reports
changes, and the owner paints.

```js
const vc = ctx.ui.variableControl({
  mount: ctx.$("myVarSlot"),
  dataset: () => run,           // dataset-shaped (matrices, bounds, nTimes) or null
  colorDataset: undefined,      // what the legend and stats are built from (default: dataset())
  variables: () => [{ key, label, units, scale, offset, disabled }],
  show: { variable: true, scale: true, range: false, colormap: true, units: false, legend: true, stats: true },
  value: { variable, scale, colormap, range },
  legend: undefined,            // () => ({ title, min, max, colors }) for a legend-only owner
  setting: undefined,           // a settings component key (URL + saved)
  idPrefix: "my",
  onChange(value, what) {},     // what: "variable" | "scale" | "range" | "colormap"
});
vc.value; vc.refresh(); vc.setTime(i); vc.legend();
```

Legend and stats come from `derived()` and `color/*`, so any dataset-shaped
store works. Variables in m³/s go through the flow-units picker; others may
carry `scale` / `offset` from file to display units. A diff dataset
(`isDiff`) gets diverging colour maps and signed scales. Paint as the core
does: the paint expression is set per (variable, scale); a timestep change
only writes feature-state (`map/statepainter.js`).

## Services

A plugin exposes an API by returning `{ service }` from `setup`.

- **Another plugin** uses it through `ctx.use(id)`, which is only allowed
  for ids listed in its `requires` / `optional`. It returns `null` while
  that plugin is off, so an optional dependency must cope with that and
  resubscribe through `ctx.onPlugins(fn)` when plugins change.
- **The core** uses it through `peekPlugin(id)` (`plugins/host.js`) and
  always has a fallback, resubscribing on `onPluginsChange(fn)`.
- Announce changes through the service (an `onChange(fn)`).

Current services:

| Plugin | Service | Used by |
|---|---|---|
| `forcing` | `state`, `onChange`, `hasSource`, `setTimeIndex`, `loadLatestShortRange`, `loadViewport` | sim (rain mode) |
| `flow` | `particles` (its entry), `state`, `erosionState`, `fieldZoom`, `rebuildField`, `commitErosion` | erosion |
| `usgs` | `meta`, `site`, `siteGroups`, `showSite`, `onChange` | core: gage tooltip, run gages, search |
| `winds` | `showAt`, `fetch`, `windAt` | — |

## Core libraries worth knowing

- `config.js` (`isValid`, `FILL_VALUE`, `REACH_SETS`, `TIMELINE_COLORS`),
  `state.js` (`state.data`, `map`).
- `data/access.js`: `valueAt`, `seriesAt`, `derived`, `hasVariable`,
  `datasetVariables`, `variableInfo`, `stepTotals`.
- `color/*`: colour maps, scales and MapLibre expressions.
- `map/statepainter.js`: on-screen feature-state painting.
- `map/divides.js` (the catchment under a point), `data/networks.js` (the
  NWM COMID table, the NextGen ↔ NWM crosswalk), `dem/` (DEM tiles,
  mosaics, routing, terrain edits, and `dem/buildings.js`'s "Buildings in
  the terrain": `buildingsInTerrain()`, `onBuildingsInTerrain(fn)` and
  `buildingsFor(box, tileSize)` for a DEM task request).
- `ui/dom.js` (`labeledRow`, `iconButton`, `escapeHtml`: build panel rows
  through these), `ui/colormap.js`, `ui/sliders.js`, `ui/hydrosection.js`.
- `units.js` for any flow value shown to the user.

## Checklist for a new plugin

1. A folder under `src/plugins/<id>/` with `index.js` (manifest) and
   `plugin.js` (`setup`); a line in `src/plugins/index.js`.
2. Ids, classes and layer ids prefixed with the plugin id.
3. What's drawn is an entry or a track; the panel only holds settings.
4. Anything put up by hand is taken down in `ctx.onOff`.
5. A loader that downloads much shows an estimate first and confirms above
   a threshold (the connection may be slow; range-read only what's needed).
6. Worker tasks are pure and listed in `workerTasks`.
7. `node scripts/check-imports.js` passes, and the plugin turns off and on
   cleanly from the panel menu.
8. A paragraph for the plugin in `CLAUDE.md` and a line in `README.md`.
