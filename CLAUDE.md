# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A browser-only map viewer for ngen-datastream t-route outputs. It browses the
CIROH community S3 buckets, loads a run's NetCDF/Parquet results client-side, and
paints per-reach flow/velocity/depth on the hydrofabric flowpaths over time. See
`README.md` for the feature list and the full module tree.

## Commands

There is **no build step, no package.json, no test suite, and no linter**.
Third-party libraries load from CDNs (MapLibre GL via a small module script in
`index.html` that sets the `maplibregl` global, since v6 is ESM-only; PMTiles via
`<script>`; jsfive, hyparquet, icechunk-js + zarrita via dynamic `import()` inside
the parse worker).

- **Run:** `bun serve.js` (or `PORT=3000 bun serve.js`). It must be served over
  HTTP — the ES modules and the module Web Worker will not load from `file://`.
  `python3 -m http.server 8000` also works. `serve.js` live-reloads open pages
  on any file change (CSS-only changes swap stylesheets in place); `RELOAD=0`
  turns that off.
- **Syntax-check a module** (no tooling, so this is the fastest sanity check):
  `node --check --input-type=module - < src/<file>.js`
- **Import rules:** `node scripts/check-imports.js` (leaves import nothing, the
  core never imports a plugin, plugins never import each other, worker-side
  modules stay pure).
- **Live-routing wasm** (only when touching `wasm/mc_route`):
  `cargo test --manifest-path wasm/mc_route/Cargo.toml` (includes a parity test
  against rs_route's kernel), then `./build-wasm.sh`. Its output in
  `src/vendor/mc_route/` is committed — never hand-edit it.
- **Deep link:** `?bucket=<name>&path=<prefix>` navigates the S3 browser on load.
- **Single-file build (optional):** `./build.sh` writes `dist/datastream_viewer.html`
  and its sidecar workers + wasm through a pinned `bunx bun@…`. A new
  `new Worker(new URL(...))` needs a line there, and a URL that is valid relative to
  the html file (`import.meta.url` is the page in that build).

## Architecture

`src/main.js` is a thin entry; `map/init.js` creates the map and wires all event
listeners. `state.js` and `config.js` are dependency leaves (import nothing) — the
shared mutable singletons live in `state.js`, including the map instance, which is
a **live binding** set once via `setMap()` so every module sees it after init.

Three cross-cutting design decisions explain most of the code and are not obvious
from any single file:

### 1. The in-memory data model

A loaded run lives in `state.data` as **feature-major `Float32Array` matrices**,
indexed `matrix[featureRow * nTimes + timeIndex]`. `state.data.index` maps a
feature id → row. `-9999` (`FILL_VALUE` in `config.js`) is the missing-data
sentinel; test it with **`isValid(v)`** from `config.js` (and `RESULT_IS_FILL`
for MapLibre expressions) rather than writing the `-9998` threshold by hand.

Read a cell with `valueAt(variable, row, timeIndex, data = state.data)` and a
whole reach with `seriesAt(dataset, reachId, variable)`, both in `data/access.js`.
Every accessor there takes the dataset it works on and only *defaults* to the
active run, because the hydrograph and the diff pickers routinely need a run
that isn't the one on the map.

`time` is **always absolute epoch milliseconds** when `data.timeAbsolute` is
true — the parsers normalize it (NetCDF converts its seconds-since-`refTime`
where `refTime` is in hand). Nothing downstream branches on file format to
decide the clock's units. A run whose reference time was unparseable keeps raw
seconds and sets `timeAbsolute: false`.

A run may leave variables out (NWM output has no depth): its `matrices` then
lacks the key — parsers, merge and diff only build what's there — and anything
listing variables for a run goes through `hasVariable` / `datasetVariables`
(`data/access.js`). The Run panel's variable buttons disable the missing ones,
and a run without the chosen variable is painted with the first it has (the
choice is kept for the next run that has it).

Bounds, distribution samples, class breaks and per-timestep totals are derived
from these matrices and cached per (dataset, variable) through
**`derived(dataset, variable)`** in `data/access.js` — not bolted onto
`state.data` ad hoc. The `color/*` functions are pure and take
`(dataset, variable, scale, palette)` parameters, so they work for any loaded run.
`stepTotals(dataset, variable)` (per-step sum and count) feeds the run's
timeline clip and the variable control's stats.
Every colour map lives in `color/colormaps.js` (sequential, then diverging),
shared by runs, diffs and forcings; `ui/colormap.js` builds the pickers, which
list diverging maps first for a diff. A diff (`isDiff`, bounds symmetric about
zero) gets the **signed** form of every scale — the transform is applied to
|v| and the sign restored, and quantile / Jenks classify |v| and mirror the
breaks — so zero always sits on the palette's middle.

### 2. Painting via MapLibre feature-state (not repainting)

The flowpaths line paint expression is set **once per (variable, scale)** in
`map/paint.js` using expressions from `color/expressions.js`; those expressions
read `["feature-state", "value"]` (see `RESULT_VALUE` in `config.js`). Changing
the timestep therefore does **not** touch paint — it only writes new feature-state
values. The on-screen bookkeeping lives in **`map/statepainter.js`**
(`createStatePainter`), which sets state for **only the features currently on
screen** (`queryRenderedFeatures`), tracks what it has already painted for the
current `variable:timeIndex` key, and reruns incrementally as tiles stream in
or the viewport moves (wired in `map/init.js` via `movestart` / `idle` /
`sourcedata`, rAF-coalesced). `map/paint.js` owns the flowpaths painter
(`updateFeatureStates` / `scheduleFeatureStateUpdate` are its methods) and
`plugins/forcing/paint.js` owns a second one for the catchments; each painter has its
own view-dirty flag, so there's no global one in `state.js`. When touching
color scales or painting, preserve this: expression = per-variable,
feature-state = per-timestep.

**Two reach networks.** `REACH_SETS` in `config.js` lists them: the
hydrofabric `flowpaths` (wb-N ids) and the NWM v3 `nwm-flowlines` (COMID ids,
RouteLink v3.1.6 attributes, **MLT** tiles: `encoding: "mlt"` on the source).
Each has a line layer, a fat invisible hover layer and an id label. A dataset
names its network in `reaches` (absent = hydrofabric) and `reachSetOf(data)`
resolves it; `map/paint.js` keeps one painter per network and only the active
run's has anything to paint, the sourcedata handler only feeds tiles of
`activeReachSource()`, and hover/click/`reachAt` follow the run's network.
`flowpathstyle.js` keeps paint per line layer (`setFlowpathPaint(prop, value,
layer)`). The live sim stays on the hydrofabric. NWM tile facts that matter:
z0–6 carry only id + `order` (attributes start at z7, so width expressions
`coalesce`), `lake`/`gages` are omitted when empty, z12 has extent 65,536,
reaches shorter than a tile unit are missing below z12, and the tiles'
`upstream_id`/`num_upstreams` are numbered over the NWM `to` tree, so they
can't be compared with the hydrofabric divides'. The map sets
`zoomLevelsToOverscale: undefined`: MapLibre 6's default clips tiles past a
source's maxzoom, and at z14 `querySourceFeatures` then returns ~10 flowpaths
rather than the tile's ~100, which would cut the sim's network and reach lengths,
the flood map's lines and "Load viewport" down to the view.

The painter tracks a `paintedAll` flag plus a small delta set rather than a
per-id `Set`: on a bare timestep change every on-screen feature must be
repainted anyway, so a full-size Set whose every lookup misses was pure
overhead. It also reuses one feature descriptor object across the loop.

### 3. The parse/merge worker boundary

Heavy, one-shot work — NetCDF/Parquet decoding, CONUS merge, bounds — runs in a
module worker (`data/workers/parse.worker.js`), which imports jsfive/hyparquet
lazily. Parsers return `{ time, timeAbsolute, nTimes, featureIds, matrices, refTime }`
where `matrices` is keyed by `VARIABLE_KEYS` (from `config.js`) — never a
hardcoded flow/velocity/depth triple, so adding a routed variable is a
`config.js` edit. Parsed matrices are **transferred** (not copied) back to the main thread,
which owns them from then on; that is deliberate, because feature-state painting
reads them synchronously every frame during playback, so a per-frame worker
round-trip would add latency. `data/loader.js` runs a bounded worker pool: a
single file is one `parse` task; a CONUS load fans every VPU file across the pool
then sends the results back in for a `merge` task. Every reply carries its
payload as `result` (the protocol is listed at the top of `parse.worker.js`);
the forcing loader shares the same pool through the exported `runTask`.

**Worker-side modules** (`data/workers/**`) must stay pure — no DOM, no map, no
`state.js`. They may import only `config.js`. Parsers receive their CDN library as
a parameter so the "which import form works" question is isolated to the worker
(jsfive's `+esm` build exports `File` as a named export with no default, hence the
`mod.default ?? mod` fallback).

### Flow units (`units.js`)

Flow is always m³/s in memory, in paint expressions and in colour scales. The
"Flow units" picker only changes what's shown: format a flow value with
`toDisplay(v, units)` / `displayUnits(units)`, which convert only when `units`
is `m³/s` (so qkrig's mm/h passes through). Subscribe with
`onFlowUnitsChange` to re-render. The live sim still shows m³/s.

### Settings, links and sharing (`ui/settings.js`, `ui/sharepanel.js`)

Every link-able or remembered piece of state is a **component** of the
settings store: `setting({ key, label, default, encode, decode, … })`. Its
value starts from the URL if it has the parameter (and it decodes; a bad one
is warned and ignored), else what's saved, else the default. `set(v)` is an
app change (URL + saved if `remember`), `note(v)` a change made by code
(URL only), so opening a link changes nothing saved until the user changes
something, and then only that component. Everything saved is one
localStorage entry, `settings`; a component's `legacy()` reads where it used
to be saved, once. A component is mirrored to the address bar once it has
changed or if it came in the URL, so a plain visit's URL stays plain.
`merge: "keys"` components (`layers`, `open`) are a Set saved per key
(`setKey`/`noteKey`). `mirror: false` (`styles`) stays out of the address bar
unless a link brought it; `url: false` (`panels`) is never in a URL.

Core components: `layers` (`map/layers.js`), `open`, `s3`
(`bucket`+`path`) and `map` (`ui/url.js`), `units` (`units.js`), `run`
(`ui/runpanel.js`: variable, scale, colour map, range), `styles`
(`map/mapstyles.js`) and `panels` (`ui/panelsettings.js`); plugins add
theirs through `ctx.setting` (`nwm`, `rain`). A title click remembers that one panel open or closed
(`savePanelOpen`); only a link's `open=` gets the highlight. `map`, `s3` and
`nwm` aren't remembered by design.

The Share button in the sidebar header lists every component with a
summary and builds a link from the ticked ones (`shareLink(keys)`). A
component at its default starts unticked, ticks are remembered, and Map
styles start unticked every time.

### The layers menu (`map/layers.js`, `ui/layersmenu.js`)

Everything drawn without a time axis is a **layer entry**:
`layerEntry({ key, label, group, default, show, hide, available, hint })`,
listed under its `layerGroup` in the menu at the map's bottom left, with an
eye. The 3D terrain and hillshade buttons under the zoom
(`map/controls.js`) are those two entries' eyes in another place, following
the entry wherever it changes; the same file has the map's "Report an issue"
button (a new GitHub issue with the view's link in its body).
Visibility is the `layers` component (each entry declares its own
default per key): `e.set(on)` is a change made by code (URL only),
`e.toggle()` / `e.setByUser(on)` the eye (saved, that key only). Code that
shows a layer itself (the context menu's catchments, the flood panel's
terrain) uses `set` — the `set…Visible` exports of `map/interactions.js` and
`map/gages.js` — never `setByUser`. `show` / `hide` run once the map has
loaded, then on every change. A group with `eye: true` gets a header eye
that hides all its entries and restores the same set (or the group's
`defaults`: HUC 2/4/8), or does what the group's own `visible`/`toggle` say
(a GeoPackage's switch). A group with a `parent` is listed inside it (each
package under "GeoPackages"). `persist: false` entries (GeoPackage tables, the
winds point) stay out of `layers=` and aren't saved. An entry's `panels()`
(the host gives a plugin's: its own and those of the plugins on that require
it; annotations name theirs) hide it from the menu and the map while all of
them are hidden in the panel settings menu (a hidden panel opened anyway
counts as shown): `visible` reads false, `chosen` keeps its state, and a
MutationObserver on the sidebar re-applies on any change. Something an entry's
`available()` reads changed: `refreshLayerEntries()` redraws the menu.
An entry's `style` (a `STYLE_TARGETS` key in `map/mapstyles.js`, a
`session: true` one being unsaved, as GeoPackage tables are, or an inline
`{ label, props, values, set }` target) gives its row a gear that opens that target alone in the **style window**
(`ui/stylewindow.js`): centred, not modal, closed by × or Esc. The Map
Styles panel is the other view of the same values and is rebuilt when the
window closes (`refreshStylePanel`). A target naming its `layers` gets an
**advanced** section in both (`ui/styleadvanced.js`): the layers as
pretty-printed style JSON (`map.getStyle()`, less `visibility`); Apply keeps
what changed as overrides in the target's values (`advanced`, saved), laid
on after its `apply()`, with each property's value from before kept
(`baselines` in `map/mapstyles.js`) so clearing or Reset puts it back. The map is made
with `validateStyle: false`, so the setters pass `{ validate: true }` and
the map's `error` events are collected; unknown property names are caught
first (MapLibre throws an unhelpful TypeError on them).

**Panels are settings only.** Opening or collapsing one starts or stops
nothing (an annotation tool is the exception: collapsing gives the map
its clicks back). What's drawn is shown from the menu, or from a timeline
track's eye. One convenience: an entry marked `withPanel` is shown (`set`,
not saved) when its panel is opened by its title, and hidden again if the
panel is collapsed within 5 s, with whatever showing it turned on (the
water level's terrain) and unless the user set it meanwhile
(`ui/panels.js`): USGS sites, flow particles, the wetness index, the sim's colouring, NEXRAD
stations, the winds point, annotations, the flood mode's
entry, and HUC 2/4/8 when no level is on. Entries per mode: base map (incl. "Buildings in the terrain",
`dem/buildings.js`), networks, the run's gages (+ labels), USGS
sites (+ labels, density),
the sim's colouring (start/stop stay in its panel), HUC levels, flood (water
level, which turns terrain on, and the run's flood map;
showing one hides the other), flow particles (erosion has its own checkbox,
which shows them), the wetness index, NEXRAD stations, annotations, the winds point and the
GeoPackages. Forcings, rain, NEXRAD scans and the run are tracks. Forcings and
rain hide by **opacity**, not `visibility`: `FORCING_LAYER` must stay
rendered for catchment clicks and viewport queries. The run's eye hides its
colouring (`setRunColouring` in `map/paint.js`; the network's entry hides the
lines). Track visibility isn't saved yet.

### The plugin host (`plugins/host.js`)

Each optional mode is a plugin in `src/plugins/<id>/`: `docs/plugins.md` is the
spec for writing one, `docs/plugin_todo.md` what is left of the migration.
`plugins/index.js` lists the known plugins (`{ id, load, enabled, after? }`;
`after` is the panel id it follows); `bootPlugins()` runs last in `init()`.
A manifest's `panel`, `css` and `workerTasks` are paths relative to its
folder (`"panel.html"`), resolved by the host (`pluginUrl`), so the
single-file build only has to copy them to `dist/<id>/` (`build.sh` does;
worker tasks under `<id>/worker/` are built there). The `plugins` setting
(`merge: "keys"`) says which are on: `plugins=a,b` is exactly those,
`plugins=+a,-b` edits the receiver's set (settings' `decode(s, base)`), and a
link's `layers=<id>.x` / `open=<id>` turns a plugin on for that visit
without saving it. The host imports every manifest, drops plugins whose
`requires` are off, sorts by `requires`/`optional`, builds each panel shell
(`<id>Panel`, `data-url-key=<id>`, `panel.html` fetched into `.panel-body`,
`panel.css` linked; `makeCollapsible` + the panel menu's `addPanel`), then
calls `setup(ctx)`. The panel menu lists every plugin with an enabled switch:
on loads it now (with what it requires); off hides its panel, entries,
tracks, layers, style targets, legends, drop acceptors, deck layers and
credit (with what requires it), and it's gone at the next reload.

What `ctx` maps to: entries are `layerEntry` keyed `<id>.<key>` in a group
per plugin (the manifest's `layerGroup` `{ label, order, eye, defaults }`
shapes it; `defaults` name entry ids), with `whileShown.onMap/on` (attached
on show, detached on hide) and a `legacyKey` that renames what was saved or
linked under an older key (`layers=huc8` before the plugin);
`ctx.layers.add(spec, slot)` puts a layer just under a **slot layer**
(`SLOTS` in `map/basemap-style.js`: empty `background` layers marking dem,
under-rivers, over-catchments, boundaries, points, point-labels, top), and
every plugin layer and source is re-added from its spec on `style.load`;
tracks are keyed `<id>.<key>` and their eye is saved in `layers=`;
`ctx.style.target` is `registerStyleTarget` (`map/mapstyles.js`, keyed
`<id>.<key>`; saved values of targets not registered are kept, and a
target's `legacy` key moves values saved under an older key to it);
`ctx.files.accept` is `acceptFiles` (`ui/files.js`, the window's capture-phase
drop host); `ctx.legends.add` is `addLegend`
(`ui/legends.js`; the run registers one, and Export draws every visible one);
`ctx.worker.run(task, msg)` sends `{ type: "plugin", module, task }` to the
parse pool, which `import()`s the manifest's `workerTasks[task]` once and calls
it as `fn(msg, { lib })` (`lib("hyparquet")` etc. are the lazy CDN loaders);
`ctx.onMap("settled", fn)` is `onSettled` (`map/settled.js`);
`ctx.contextMenu.add({ order, items })` is `addContextMenuItems`
(`ui/contextmenu.js`: providers get `{ point, lngLat, catchment, reach }`;
the core's items are 10–30); `ctx.clicks.capture({ down, move, up, click,
cursor, touch })` is `capturePointer` (`map/capture.js`: the map's left button
for one owner until released, taken in the capture phase like the
annotation tools); `ctx.hover.section({ order, enabled, rows })` is
`addHoverSection` (`ui/overlaytooltip.js`: `rows(point)` gives `{ title,
rows }` or nothing); `ctx.search.add({ order, prefix, open, suggest, clear })`
is `addSearchProvider` (`map/search.js`: rows `{ text, sub, title, color,
className, dotClass, run(search) }`, sorted among the core's by `order`; a
provider whose `prefix(text)` claims the query gets it alone; `search` has
`setText`, `setStatus`, `begin`, `frame(bounds)`, `points(lonLats)` and
`gage(id)`); `ctx.hover.refresh()` redraws the tooltip under a still cursor
and a section's answer may carry an `outline` (`{ divide }` or `{ key, ring }`);
`ctx.runs.load(dataset, { label, key, bounds, fitView })` is `showAssembled`
(source key `<id>` or `<id>.<key>`); `ctx.hydrograph` is `definePlot`,
`addProvider` (id prefixed, gated on the plugin), `open`, `target`, `refresh`,
`onTarget`; `ctx.clicks.add({ layers, priority, enabled, onClick })` is `addClickHandler`
(below the core's reach and gage clicks); `ctx.on(target, type, fn)` is a DOM listener dropped when
the plugin is turned off. `ctx.url(ref)` resolves a path in the plugin's folder
(a DEM task module) and `ctx.onOff(fn)` runs cleanup when it's turned off. Services:
`setup` returns `{ service }`, `ctx.use(id)` (listed deps only, null while
that plugin is off) and the core's `peekPlugin(id)` (always with a fallback;
`onPluginsChange(fn)`, a plugin's `ctx.onPlugins(fn)`, fires when plugins
turn on or off, to resubscribe). `ctx.claim(resource, { onRevoke })` takes
a reach network exclusively (below, under the live sim). A panel's old `open=` key maps to
its plugin's id in `ui/url.js` (`gages` → `usgs`).

### The variable control (`ui/variablecontrol.js`, `ui/runpanel.js`)

A component, not a plugin: one instance per owner, bound to that owner's
data. `variableControl({ mount, dataset, colorDataset, variables, show,
value, legend, setting, onChange })` renders the variable buttons, scale,
range, colour map, flow units, legend and stats, and reports changes; the
owner sets state and paints (expression = per-variable stays the owner's).
Legend and stats come from `derived()` and `color/*`, so any
dataset-shaped store works; a `legend: () => ({ title, min, max, colors })`
owner gets only the legend. A variable's `units` in m³/s go through
`units.js`; others may carry `scale` / `offset`. A diff gets diverging
maps first and its own colour map, which isn't saved. `setting` makes the
value a settings component, written as the user's choice (a run lacking
the chosen variable doesn't overwrite it). The **Run** panel (merged Dataset
Info + Display Variable, `runPanel`; saved layouts' `dataPanel`/`varPanel`
map onto it) is the core's instance, with `setting: "run"`; its legend is
the map key's `run` entry. Plugins get it as `ctx.ui.variableControl`,
destroyed when turned off. The forcing panel still has its own controls
until it migrates.

### Panel settings (`ui/panelsettings.js`)

The sidebar header's menu shows/hides and reorders the panels (its header:
Show all, Hide all, Reset, and Minimize/Maximize, which shrinks the sidebar
to its header, `.sidebar.hide`, not saved), saved as the
`panels` setting (ids in order, hidden ones prefixed `-`; migrated once from
the old `panelLayout` cookie). It moves the real
DOM nodes, so panels stay direct children of `.sidebar-content` and each needs an
`id` and a `.panel-title`. A new panel needs nothing else: one missing from the
saved layout takes its `index.html` place. `.panel-hidden` only applies to a collapsed
panel, so code that opens a panel (`open=`, `ctx.open()`) still reveals it.

`ui/overlaytooltip.js` is the hover tooltip for the sections plugins add
(forcing's, rain's, HUC's): a section shows while its data does, whatever the panel
is doing. The catchment outline is a line layer on `divides`
driven by feature-state, because a `setFilter` per hover would reload its tiles.

### Module dependency notes

Keep `state.js` / `config.js` as leaves to avoid cycles. `ui/settings.js`
imports nothing either, so any module can register a component. `ui/dom.js` is also a
leaf (shared `labeledRow`/`iconButton`/`escapeHtml` builders) — build panel rows
through it rather than concatenating HTML, so escaping stays structural.

There are a few benign runtime cycles around `ui/time.js` (with
`ui/hydrograph.js`, and `map/paint.js` ↔ `map/interactions.js`). Every one of
them only calls across the cycle **inside functions**, never at module-eval time
— safe, but don't add eval-time uses of those imports.

### The live routing sim (`plugins/sim/`)

A plugin (`optional: ["forcing"]`), not a dataset: `network.js` collects
reaches from `querySourceFeatures` over the flowpath tiles and ships their
columns to `sim.worker.js`, which owns the wasm `Network`. Each animation
frame posts one step batch (never more than one in flight); the reply
carries only the reaches the wasm side reports dirty, as wb-id / q arrays,
and the main thread writes their feature-state. Deposits and the
hovered-reach readout go through messages too — `reachState()` returns
`undefined` while a probe is out and fires `onSimUpdate` when it lands.
Every message carries an `epoch`, bumped on start/stop, so late replies from
a stopped sim are dropped. It rebuilds on `moveend`/`sourcedata`, never
`idle` — a running sim keeps the map from idling. In the worker, the
typed-array views onto wasm memory detach whenever memory grows, so go
through `liveViews()` rather than caching them. `brush.js` and `rain.js`
import `network.js`, never the reverse (they listen through `onSimUpdate`).
The brush holds the map's left button through `ctx.clicks.capture({ touch:
true })` while it's on. Rain mode loads forcings through the forcing
plugin's service (`ctx.use("forcing")`, null while it's off: it says so)
and sends the worker a per-catchment (cat-N → wb-N) qlat table per forcing
hour; the worker floors each reach's qlat at that value before every 5-min
step on its own clock and loops the series when it runs out.

**Exclusive networks** (`map/claims.js`, `ctx.claim`): one owner paints a
reach network's feature-state at a time. `promote()` claims the run's
network (`reachSetOf(data).feature.source`) as `"run"`, `clearData()`
releases it; the sim claims `"flowpaths"` on start. Claiming revokes the
current holder synchronously (the run's revoke is `clearData`, the sim's
`stopSim`), so starting the sim clears a hydrofabric run, loading one stops
the sim, and no subscriber order matters. An NWM run and the sim coexist.
Ask `claimant("flowpaths")` who holds it.

### qkrig (`data/workers/parsers/grid.js`, `map/grid.js`)

A qkrig day folder (`outputs/qkrig/qkrig.YYYYMMDD/`) has two loadable
products, and the S3 browser's file picker chooses between them
(`s3State.fileChoices`; the parquet is the default):

- `qkrig_output_YYYYMMDD.parquet`: the same long format as t-route parquet
  (`feature_id`, `time`, `type` = "cat", `qkrig_mm_hr`), ~830k catchments ×
  24 h ≈ 20M rows, brotli. `feature_id` is cat-N, whose number is its
  flowpath wb-N's, so it's an ordinary hydrofabric run.
  `PARQUET_COLUMN_ALIASES` (`config.js`) reads `qkrig_mm_hr` into the `flow`
  slot and relabels it (`variableInfo`). At that size the parquet parser
  reads one row group at a time, in two passes (ids/times, then values),
  with columns as typed arrays: no per-row `get()`, no `Number(bigint)`
  (64-bit ints are read as word pairs), and the time column's repeating
  cycle predicted rather than looked up per row. Don't regress those; a
  qkrig day parses in ~4 s.
- Hourly grids, below.

`outputs/qkrig/qkrig.YYYYMMDD/HH/interp_YYYY-MM-DD_HH.nc` is one hour of
USGS streamflow kriged onto a regular 200 × 200 lat/lon grid (`z_interp`,
mm/h, NaN outside the kriged area; no time variable — the hour is the
`date`/`hour` global attributes). `parseNetCDFBuffer` hands any file with
`z_interp` to the grid parser, which makes the cells the features (id =
latRow × nLon + lonCol + 1, only cells with a value) on the `grid` reach set
with `reaches: "grid"`, the centres in `data.grid`, and the value in the
`flow` slot relabelled through `data.variableInfo` — so read a variable's
label/units with `variableInfo()` (`data/access.js`), not `VARIABLES`
directly. `mergeDatasets` unions a day's hours as it does VPUs. `map/grid.js`
builds a GeoJSON square per cell when such a run becomes active (subscribed
before the paint), and the ordinary painter colours it (`fill: true` on the
set: `fill-color`, no width). Grid ids collide with wb-N/COMID numbers, so
anything matching ids across runs (gages, hydrograph series, diffs) checks
the network first.

### NWM forecasts (`plugins/nwm/`, `data/workers/nwm.js`)

A plugin. An NWM run is an ordinary dataset with `reaches: "nwm"` and no
`depth`, assembled on the main thread (`data.js`) from one worker task per
valid hour (`hour`, `worker/nwm.js` over the core reader) and put on the map
with `ctx.runs.load`. Every `channel_rt` file covers all 2,776,734 CONUS reaches,
each variable a 1-D int32 array (×0.01, fill −999900) in three
deflate + shuffle chunks; `hdf5.js` reads the chunked layout (layout
v3, v1 B-tree) and `decodeChunk()` undoes the filters. Variable attributes
are in dense storage the reader doesn't walk, so scale/fill are constants
in `config.js` (`NWM_SCALE`, `NWM_FILL`). `feature_id` is the same sorted
COMID list in every file: it's read once and cached in IndexedDB, and its
compressed size is a fingerprint each hour re-checks. That table, the file
names (`nwmFileUrl`) and the NextGen crosswalk are core network facts in
`data/networks.js`, since the retrospective and the flood map need them too. The main thread maps
COMIDs to file rows and sends a sorted row list; the worker fetches only
the chunks those rows fall in. "Load viewport" takes the COMIDs in
the NWM flowline tiles loaded for the view (`querySourceFeatures`, turning
the layer on with `setNwmVisible`, which doesn't save), so below z12 short
reaches are left out, as the tiles leave them out. The panel has no
stride / window / order options: each configuration's `stride` and `hours`
in `NWM_CONFIGS` apply. File names are built
from `NWM_CONFIGS`, not listed; the newest cycle is found by HEADing each
candidate's last file.

### The hydrograph (`ui/hydrograph.js`)

One dock, one place (a target `{ reachId, reaches, catId, site, lonLat, from }`),
a stack of plots on one time axis. `"main"` is the run variable's (metrics, A/B
compare, the diff strip, the measure tool); other plots
(`defineHydrographPlot({ id, label, units, kind, height })`) stack above it,
nearest first in definition order, and a series in a second unit gets a right
axis. Everything charted comes from **providers**
(`addHydrographProvider({ id, order, applies, series, section, emptyHint })`):
`series(target, { variable, window, status, current })` returns series or a
promise of them; a `section` builds load controls in the side panel
(`ui/hydrosection.js` has the builders), rebuilt per target and variable.
Series with `reference: true` (USGS) are what the runs are scored against.
Providers: `ui/hydrocore.js` (runs, USGS) and the `forcing`, `nwm`
(retrospective) and `rain` plugins' `hydro.js`; plugins add theirs through
`ctx.hydrograph`. `refreshHydrograph()` re-asks them; `onHydrographTarget(fn)`
follows the open target. A plot click seeks the timeline.

### NWM retrospective (`plugins/nwm/retro.js`, `worker/retro.js`)

Single-reach series from the retrospective 3.0 `chrtout.zarr` for the
hydrograph (its "NWM retrospective" section shows for NWM reaches, which can
be clicked with no run loaded). The zarr's `feature_id` is the operational
COMID list in the same order, so a reach's column is its row in the cached
operational table (`nwmFeatureTable()`). A window costs one 672 h × 30,000
reach chunk per 28 days, 1–8 MB each, so the estimate HEADs every chunk
rather than guess. The worker decodes with zstddec (wasm, CDN, lazily
loaded in `parse.worker.js`), one 80 MB chunk at a time.

### Rainfall (`plugins/rain/`)

A plugin. MRMS, IMERG Late and CHIRPS final from dynamical.org, listed in
`RAIN_PRODUCTS` (its `constants.js`): a mode of its own, in `rainState` (its
`state.js`), with its own
clock (`setRainTimeIndex()` is the only way to seek it; the timeline keeps it
with the other layers). Store URLs come from STAC, since their paths
carry a version. They're Icechunk, read by `icechunk-js` + `zarrita` (esm.sh,
the parse worker's `lib("icechunk")`, passed to the pure reader in
`worker/rain.js`); each worker opens its own
store.

- **Chunks are time-major**: one inner chunk holds a whole time block (MRMS 27
  days × 1° × 1°; IMERG 30 days × 10°; CHIRPS 1 year × 3°). So one map frame costs
  the same as the block, and one cell costs a chunk per block. Whole-CONUS MRMS is
  ~490 MB; `planRainLoad` measures any load from the shard indexes (a few kB each)
  first, and the panel confirms above `RAIN_CONFIRM_BYTES`. Nothing touches the
  network until a Load button: opening a reach stays free.
- A load is sampled (every Nth cell, not averaged) to fit `RAIN_MAX_CELLS` and
  `RAIN_MAX_MEMORY_BYTES`, and held as `frames[t][row][col]`, float, in the
  variable's display units. A chunk is one `rainTile` task on the pool.
- **Cells** draw on a canvas source. Its corners are interpolated in Mercator and the
  grid is regular in latitude, so canvas rows look up the grid row at their own
  latitude (`rowLut`). **Catchment means** go through a second state painter on the
  `divides` source, with the feature-state key `rain` so forcings can be painted on
  the same features. A divide comes in one piece per tile, so its cell list is
  gathered across pieces, and the table is rebuilt as divide tiles land.
- The **hydrograph** provider (`hydro.js`) shows one cell's series (the
  target's point: the middle of the reach's geometry in the loaded tiles, else
  its gage) on the `"rain"` plot above main: other units, no place in the
  skill scores.
- **Credits:** `credit.long` is shown in the panel and hydrograph section
  (`credit.js`), `credit.short` on the map while the layer is on (`ctx.credit`).
- The `rain` setting is the product, variable and dates
  (`rain=mrms/precipitation_surface/2024-05-01/2024-05-07`); a link fills the
  panel but doesn't load. The hover section (`ctx.hover.section`) names its
  cell or catchment as the tooltip's outline.
  `map/credits.js`'s `setMapCredit(owner, credit)` swaps MapLibre's
  `AttributionControl`, which has no API to change its text. So the map is
  created with `attributionControl: false`.

HRRR and URMA are next: see `docs/todo.md`. They need the virtual stores (GRIB byte
ranges, one whole-domain chunk per step), so most of the above assumptions don't
carry over.

### Forcings (`plugins/forcing/`)

A plugin, and a mode independent of `state.data`: ngen forcing files painted
on the catchments (the `forcing-divides` fill on the `divides` source, a core
layer, since catchment clicks and viewport queries use it), with state in
`forcingState` (its `state.js`). A t-route run and forcings can be on screen at
once — their feature-state lives on different sources.

- **Nothing is downloaded whole.** Each forcing variable is a contiguous
  (catchment × time) float64 matrix, so rows are fetched with HTTP Range
  requests. `data/workers/hdf5.js` is a small async HDF5 reader (only the
  subset these files use; anything else throws "unsupported") that finds each
  variable's byte offset and the ordered `cat-N` ids in ~10 requests;
  `layout.js` caches that per file URL in IndexedDB. Offsets differ
  per file, even between cycles, so the URL is the only safe key.
- **Row order is not spatial**, so a viewport's rows are scattered through the
  file. `planRuns()` in `data/workers/ranges.js` picks the merge gap per
  request by a cost model (requests × `RANGE_REQUEST_COST_BYTES` + bytes;
  `data/workers/ranges.js`, shared with the NWM reads);
  the main thread runs the same function to estimate a load before it starts,
  and the panel confirms big ones. Don't swap in a fixed gap.
- **The store is sparse** (`store.js`): catchments get a slot as they
  load and the matrices grow by doubling, with the same
  `matrix[slot * nTimes + t]` shape as a t-route dataset, so `valueAt`,
  `seriesAt`, `derived()` and `color/*` work on it unchanged. `index` is keyed
  by the numeric catchment id (the divides tiles' feature id). Bounds and the
  derived cache are recomputed after each load batch.
- **Sources** are `{ url }` (Range fetch; anything but 206 is an error) or
  `{ file }` (a dropped File, read with `Blob.slice`), so local files go
  through exactly the same path.
- `setForcingTimeIndex()` (`paint.js`) is the only way to seek the
  forcing clock, which is separate from `setTimeIndex()`'s (the timeline keeps
  them together). Changes are
  announced through `onForcingChange` (`store.js`) — panel, plot and
  paint subscribe; the loader doesn't drive the DOM.

**Clicks:** left-click on a catchment opens the hydrograph on it
(`openCatchmentHydrograph`: the same target as its wb-N, with `from:
"catchment"`) unless a reach (with a run loaded) or a gage is under the
cursor: `ctx.clicks.add` at priority 10, run by the core's `onPluginClick`
(`map/interactions.js`) after its own reach and gage clicks. Search's
`catchment-focus` event and the right-click item (order 10) do the same.
Its forcings are the `hydro.js` provider: precipitation on the
`"rain"` plot, each other picked variable on a plot of its own, the pick sticky
(precipitation + temperature by default on a catchment click). The right-click
menu (`ui/contextmenu.js`) offers forcings, the hydrograph, the upstream
highlight and winds aloft; it only opens for a right click that didn't drag,
since right-drag rotates the map.

### USGS site catalog (`plugins/usgs/`)

A plugin. Every USGS site with a continuous time series (~27k sites, ~70k
series) is on the map regardless of any run (its entries: Sites, Site
labels, Density). It comes from the Water Data API's
`combined-metadata` collection — the only one that joins series (parameter,
begin/end) to location (name, point, site type) — filtered to
`data_type = 'Continuous values'`. Its pages are cursor-chained, so
its worker task (`worker/usgscatalog.js`, `catalog`) splits it into six `monitoring_location_id`
ranges fetched in parallel (~6 MB gzipped, ~5 s; one chain is ~12 s). Only GET
with `filter-lang=cql-text` works; POST/CQL-JSON is blocked. The worker
merges series per (site, parameter) and assigns each parameter an
observation type by name (`OBS_TYPES` in the plugin's `constants.js`, which
both threads import: ordered regexes, also the colour priority).

The main thread caches the worker's output in IndexedDB (its own DB, not
the forcing-layout one) and serves it from there, refreshing in the
background after `CATALOG_TTL_MS`. `install()` derives per-site type
bitmasks (all-time and active within `ACTIVE_WINDOW_MS`), normalized
names, and **river groups**: sites whose name before the first locator word
("AT", "NR", "BLW", …) names the same waterbody, split by single-linkage
distance that grows with drainage area (so the lower Mississippi stays one
group and the many "Mill Creek"s don't merge). The GeoJSON layer carries only
`{ id, no, f }`, where `f` is the type bitmask of the site's series that pass
the panel's period (recent / any / date range) and min-record-length settings,
zeroed for sites outside its drainage-area range or failing its dams setting (`filteredMasks()` in
`sites.js`, cached per catalog + settings; the panel's counts and its
copy/save-as-CSV list, via `shownSites()`, read it too).

The dams setting ("just below a dam" within N mi / not / "no dams upstream")
is the one catalog fact not fetched in the browser: `usgsdams.json` is
built offline by `scripts/usgs-dams.js`. "Below a dam" is regex-scanned from
each site's station description (`waterdata.usgs.gov/manuscripts/<id>`, the
LOCATION / REMARKS text): one request per site and no CORS header, so the
browser can't. "No dams upstream" is GAGES-II `NDAMS_2009 = 0` (NID dams in
the watershed), else the description saying "no regulation". Retune the
regexes against a `--cache` dir rather than refetching. The network setting
(on a NextGen flowpath / NWM reach) is built offline too, by
`scripts/network-gages.js` into `networkgages.json`: the browser only sees
network gages tile by tile, and a CONUS density needs them all. A site on a
network but with no continuous record isn't in the catalog, so it can't show.
Changing those resets the source data; type
toggles rebuild just the filter and colour expressions (bit tests via
`%`/`floor`, since expressions have no bitwise ops). Both persist in
localStorage. The run's own gages
(`map/gages.js`, hydrofabric tiles) stay a core layer drawn on top and
own the hover/click where they overlap, since only they know the reach for
the hydrograph; the site dots reuse the core's gage tooltip
(`hoverGage` / `leaveGageHover` in `map/interactions.js`) and open their
station panel through `openInfoPanel` (`ui/gagepanel.js`).

The core uses the catalog only through the plugin's service
(`peekPlugin("usgs")`), and works without it: `meta(id)` for the gage
tooltip (else `fetchGageMeta()`), `siteGroups()` to filter and colour the
run's gages like the dots (else all white), `site(id)` / `showSite(id)` for
a searched gage (else the gage tiles and USGS metadata), and `onChange(fn)`.
`map/gages.js` resubscribes on the host's `onPluginsChange`.

The density heatmap (`density.js`, `layers=usgs.density`; a bare `density`
is renamed) draws the same
filtered sites as a MapLibre heatmap in real units: `heatmap-density` 1 means
the panel's full scale in sites per 1000 km². The kernel's radius is fixed on
the ground, the intensity follows from MapLibre's shader (peak =
weight × intensity × 0.3989, so the integral is known), and each point's weight
undoes Mercator's area stretch. It has its own source with `maxzoom: 3`, since
a heatmap only draws the points of tiles in view and a kernel can be wider than
a tile. Below the zoom where the radius would be under 16 px it stays 16 px
(the kernels are drawn at ¼ resolution and alias) and the intensity drops to
match, so a colour keeps its meaning. With terrain on MapLibre draws each tile
separately, so kernels clip at the z3 tile edges (seams at 90°W and 41°N).

Gage observations for the hydrograph (`fetchGageFlow` in `data/usgs.js`)
come from the `continuous` collection, which rejects a time envelope over
1100 days. The range is split into UTC calendar-year windows (one ~1 MB page
of 15-min data each), fetched three at a time with a timeout and retries for
timeouts / 429 / 5xx, each memoised and Cache-API cached on its own; a window
that still fails is counted in `failed` instead of sinking the rest.

### HUC boundaries (`plugins/huc/`)

A plugin. `huc.pmtiles` has one source-layer per level, each with `huc`
(string, keeps leading zeros) and `name`. A level starts at its own zoom
(`HUC_LEVELS` in `huc.js`) and runs to the tiles' z12. Each level is a line
layer plus an invisible fill at the `under-rivers` slot, the fill being what
its hover section queries, and is its own entry (`huc.huc8` in `layers=`; the
bare `huc8` of older links and saves is renamed through `legacyKey`, and its
style through the target's `legacy`). The source fetches no tiles while every
level is off. The group's eye hides all levels and restores the same set
(HUC 2/4/8 if none was on).

Search is a provider (`hucindex.js`, worker tasks `names` / `bounds` in
`worker/hucindex.js`). It can't use the tiles,
which can only be read by place, and USGS's WBD service is too unreliable to
query live. So `scripts/huc-index.js` builds `hucindex.parquet` offline from the
z8 tiles (~56 MB of range reads; z8 is the first zoom holding every level), to be
uploaded by hand to `map/index/hucindex.parquet`. Rebuild it if `huc.pmtiles`
changes. Name search needs every name in the browser, so opening search reads the
`huc` and `name` columns (~1 MB) through the parse pool; a unit's bounds are one row
group (~50 kB), read when it's picked. A found unit is outlined by its level's
`huc*-search` layer (the `boundaries` slot), kept separate from the toggles.

### Search (`map/search.js`)

The magnifier button at the top right pops out a box with a suggestion
dropdown: the catchment for `cat-N` / `wb-N` / a short bare number, then
the providers' rows by `order` — the USGS plugin's best-matching river group
with its gages listed under it (10), hydrologic units (20), other groups,
then sites (30; fuzzy on normalized names, `data/namematch.js` —
abbreviations expanded, spaces ignored, trigram fallback for typos — or by
site-number prefix) — and a direct lookup (40) for a full site number the
catalog doesn't have.
`huc 1027` / `huc8 kansas` lists only hydrologic units (the HUC provider's
`prefix` claims it). Enter takes the
highlighted row, else the first; a group frames and rings all its gages.
A gage is placed from the catalog (the service's `site(id)`), else loaded gage tiles, else the USGS
station metadata (`fetchGageMeta(site).lonLat`), and ringed by
`SEARCH_POINT_LAYER` (a GeoJSON source of any number of points). Catalog
coordinates win over the hydrofabric's gage point, which can sit ~1 km off.

A catchment already in loaded divides tiles is framed from its geometry.
Anything else is looked up in `hydrofabric_index.parquet` on the hydrofabric
bucket through hyparquet (CDN, lazy in the parse worker; parquet-wasm can't do
Range reads). That file isn't sorted by id, so the first search scans its
whole `id` column (~10 MB) into a sorted `cat-N → row` table cached in
`search.js` for the session; each search then reads one row's lon/lat (~2 MB,
one row group). Found catchments are outlined by `SEARCH_LAYER`, and the
hydrograph opens on them if a forcing source is set.

### NEXRAD radar (`plugins/nexrad/`)

A plugin: Level II volume scans from the public
`unidata-nexrad-level2` bucket, one per chosen station (`nexradState.radars`,
the plugin's `state.js`), each drawn as a deck.gl `PointCloudLayer` in
NEXRAD's `MapboxOverlay` through `ctx.deck` (`map/deck.js`; deck.gl is imported as ES modules from esm.sh on first use —
it's not in `index.html` — and runs on WebGPU when `requestAdapter()` succeeds,
WebGL2 otherwise; the UMD bundle can't be used because its `window.luma` lacks
the classes `@luma.gl/webgpu` extends). `source.js` downloads the file and splits it into LDM records
on the main thread (`splitRecords`), then fans byte-balanced batches across the
shared parse pool (`ctx.worker.run("decode")`); `worker/nexrad.js` +
`bzip2.js` decode them into per-cut x/y (metres from the radar) / z (metres
MSL) / value columns, and `mergeCuts` joins cuts split across batches and drops
repeated tilts (split cuts, SAILS). The display arrays are rebuilt only for
product/threshold/tilt changes; vertical exaggeration is a model-matrix scale,
so it only re-renders. The station dots are layers at the `points` /
`point-labels` slots whose clicks it owns (`ctx.clicks.own`, so no reach
or catchment panel opens under one); each radar is a `pick` track, all of
them saving one eye (`saveAs: "radars"`).
`stations.json` is a static GeoJSON of the sites, imported with
`with { type: "json" }` so the single-file build inlines it. Its coordinates
come from each radar's own Level II header rather than HOMR, because the point
cloud is placed by that header and HOMR is kilometres off for most TDWRs.

### The DEM service (`src/dem/`)

Core code the flow particles, the erosion brushes and the flood map share:
DEM tiles → mosaics → routing, and terrain edits. Each user starts **its own
instance** of `dem/dem.worker.js` (`newDemWorker()` in `dem/worker.js`), so
flood's multi-second HAND never holds up the particle field or the map's
edited tiles. What to compute over a mosaic lives with its owner as a **task
module**: flow's `field` (`plugins/flow/worker/fieldtask.js`) and flood's `hand`
(`plugins/flood/worker/handtask.js`, passed by `ctx.url(...)`). A request is `{ type: "task", module, task, epoch, id,
z, x0, y0, w, h, url, encoding, tileSize, deltas, … }`; the worker
`import()`s the module by URL once and calls `fn(req, dem)`, where `dem`
gives `mosaic()`, `rowMetres()`, `stale()` and `reply()` (for a preview).
Every top-level typed array of a result is transferred (a plugin task's
are found a few levels into plain objects and arrays). The protocol is at the
top of `dem.worker.js`. Task modules follow the worker-side rules (pure, no
DOM/map/`state.js`), and `src/dem/` worker-side modules (`dem.worker.js`,
`mosaic.js`, `tileio.js`, `route.js`, `deltas.js`, `footprints.js`) import only each other.
A core task module needs a `build.sh` line, named as its source file, and a
`new URL("./<name>.js", import.meta.url)` from a module in its own folder; a
plugin's goes in its `worker/` folder (built with its worker tasks) and is
named by `ctx.url("worker/<name>.js")`.

- **`dem/source.js`**: `demSource()` (`DEM_SOURCE`, the hillshade's
  raster-dem source: its `tiles`/`encoding`/`tileSize` are read off
  `map.getSource()`), `visibleBox()` and `boxAt()` for planning a box over
  the view.
- **`dem/mosaic.js`** (worker-side) fetches the same tile URLs, so they're
  HTTP-cache hits. It does **not** read MapLibre's own loaded tiles: those
  are private, live in MapLibre's workers, and come at whatever mixed zooms
  the terrain/hillshade picked. `dem/tileio.js` decodes them via
  `createImageBitmap` with no colour conversion or premultiplication, and the
  mosaic keeps an LRU keyed by URL. Browsers with fingerprinting
  protection perturb canvas readback (a flipped red byte is a 256 m spike),
  so when a probe detects that, pixels are read through `VideoFrame`
  instead, as MapLibre does. Tiles that 404 (past the data's
  zoom) are filled from their nearest ancestor, upsampled in that zoom's
  global pixels (reading neighbouring ancestors across their seams), so mixed
  DEM resolution is seamless. Fetch failures are counted separately so the
  field gets retried.
  It's its own worker, not the parse pool, because the tile cache lives there.
- **`dem/route.js`** (pure) routes a mosaic. `routeFlow()` (the particles)
  runs Priority-Flood + ε from the edges and the cells at or below 0 m / no
  data, which are outlets, so closed basins below sea level end there.
  Receivers are then re-picked as steepest descent on the filled surface; the
  flood's own receiver is the *lowest* neighbour, which biases flow about 40°
  toward the diagonals. Accumulation is a Kahn pass. Direction is the
  filled-surface Horn gradient on hillslopes, blended as accumulation grows
  into the direction toward the cell `LOOKAHEAD` steps down the receiver
  chain. Aiming at the next cell instead makes the bilinearly sampled field
  stall where D8 receivers converge, so keep the look-ahead.
  `drainageTree()` (flood's HAND) is the flood and tree on their own.
- **Terrain edits** (`dem/terrain.js`) are per-DEM-tile metre deltas at the
  zoom they were made at (`dem/deltas.js` resamples and sums across zooms).
  At the first edit (or buildings turned on, below) it **switches
  `DEM_EDIT_SOURCES` to the `flowdem://` protocol** via `setTiles`;
  untouched tiles are the original bytes, edited ones come from a DEM
  worker's `tile` message (decode, add, re-encode as a
  hand-written PNG, since canvas exports are perturbed by fingerprinting
  protection). So `map.getSource(...).tiles` is no longer the real URL: go
  through `demSource()` / `demTemplate()`. `map.refreshTiles` only reloads
  tiles in view, so served tiles are versioned and stale ones are refreshed
  on `moveend`. Every task request carries `deltasFor()` its box. Erosion and
  the brushes write edits (`addTerrainDelta()`); flood reads them.
- **Buildings in the terrain** (`dem/buildings.js` main-thread,
  `dem/footprints.js` worker-side): one core switch, the Base map entry
  `buildings` (off by default; nothing turns it on from code), read with
  `buildingsInTerrain()` / `onBuildingsInTerrain(fn)`. While on, the
  basemap's buildings are **burned into the DEM**: the served tiles and
  every task's mosaic get the same footprints rasterized the same way, so
  the 3D terrain, the hillshade, the flat water level, the particles and
  HAND see one surface. The basemap's `fill-extrusion` building layers
  (found by source-layer `building`) are hidden meanwhile and put back
  after; this is re-applied on `style.load`. Footprints come from the
  loaded tiles (`queryBuildings()`: `querySourceFeatures`, OpenFreeMap's
  `openmaptiles` z13–14, `render_height`; parts with
  `render_min_height > 0` skipped), packed as rings in cells of the box or
  tile (`packBuildings`, centres at +0.5), only where cells are ≤
  `BUILDING_MAX_CELL_M`. `rasterizeBuildings` (cell centres in, the taller
  wins) + `raiseBy` adds them on top of ground + edits. Turning it on
  installs the `flowdem://` protocol (as an edit does); a tile request at
  a fine enough zoom waits briefly for the building tiles
  (`buildingTilesReady`), then sends the footprints over the tile with its
  `tile` message; a tile with no edits and no buildings is the original
  bytes. Building tiles land after the DEM's, so each one landing (the
  building source's `sourcedata` with `e.tile`) is a versioned mark over
  its box, and served tiles older than a mark are refreshed with the same
  dirty-box / `moveend` machinery as edits. On/off reloads every tile
  (`setTiles` with a new generation in the URL). Building heights are
  **never in a terrain edit**: they're added per tile or mosaic, and
  erosion commits nothing under a building. DEM tasks get them as
  `buildingsFor(box, tileSize)` (null while off). Pieces of one building
  split across tiles aren't merged; rasterizing unions them.

### Flow particles (`plugins/flow/`)

A plugin: wind-map-style particles running down the DEM. Its "Particles"
entry (`flow.particles`) starts and stops it; settings are `flowState` in
the plugin's `state.js`, next to the erosion plugin's `erosionState` (the
particles read both every frame), and its constants are its
`constants.js`. Its service (`particles`, `state`, `erosionState`,
`fieldZoom`, `rebuildField`, `commitErosion`) is what erosion drives. On
the DEM service:

- **`field.js`** decides what to route: one mosaic over the view plus a
  margin, in global pixels of the DEM source's tiles at a zoom tied to the
  map's (`flowState.detail` below it), stepped down until it fits
  `FLOW_MAX_CELLS`. Pitched far ground is clipped a few screen-widths out. A
  view the current field doesn't mostly cover gets a coarse field (two zooms
  down) first, then the fine one. Requests carry an epoch, and the higher id wins.
- **`worker/fieldtask.js`** is the DEM worker task that builds the field
  (named by `ctx.url`, handed to `field.js` in setup): `routeFlow()` over
  the mosaic, then `cells.js` packs it for the particles.
- **Buildings** (the core's "Buildings in the terrain", DEM service
  above; switching it rebuilds the field): the full field waits
  (`buildingTilesReady()`, polling, since running particles keep the map
  from idling) for the building tiles, then routes over the burned
  surface, the same the map's terrain shows. Routing alone still lets
  particles across (the direction is blended and smoothed, and a roof
  slopes like its ground), so `steerRound` then points building cells
  straight out to their nearest edge (a chamfer distance) and drops the
  into-the-wall part of the direction beside one. The packed `elev` is
  the burned surface, so particles are drawn on the roofs the 3D terrain
  has; the speed under and beside buildings is the bare ground's (a wall
  isn't a slope). The field carries a `building` mask that
  `commitErosion` zeroes the erosion grid under, so a building never
  reaches a terrain edit.

`particles.js` simulates on the CPU (positions in Mercator [0, 1], so
they survive a field swap). Its `step()` is the hot loop, with sampling
inlined over one interleaved `[dirX, dirY, ±speed, elev]` record per cell
(`cells.js`, packed in the DEM worker for the settings
the field was requested with; outlets carry negated speed). Keep it free of
per-sample property lookups and module-global writes: those, not memory
traffic, were most of its cost. Trails are a **ring of `LineLayer`s**, one per
frame of trail, each holding that frame's one segment per particle and
fading by its layer `opacity` as it ages. A frame therefore writes and
uploads only the newest layer, not every trail. The newest layer always takes
the spare buffer set, because deck only re-uploads an attribute whose typed
array changed identity. Speed is
per-field normalised (90th percentile = 1) and converted with css px per
field cell, so on-screen speed doesn't depend on zoom. Positions switch to
`LNGLAT_OFFSETS` around the field centre when it's small, for float32
precision. z is the DEM × the terrain exaggeration (0 with terrain off).

When the flow overlay's device is WebGPU, **`gpusim.js`** runs the
same step as a compute shader on deck's own device (`deckDevice()`), and
particles.js keeps the CPU step as the fallback (WebGL2, or a pipeline that
fails to build). Keep the two steps in sync. On the GPU:
- particle positions are f32 field cells, remapped (x·k + c, c in f64)
  when a field lands;
- the ring is per-frame **positions** (slot i's layer draws slot i−1 → i),
  so a frame whose origin changed draws no segment;
- deck applies a new layer list only in its own rAF callback, which runs
  before ours, but a camera move makes MapLibre's `render` redraw deck
  afterwards with the list from the tick before. So the ring keeps two
  undrawn spare slots (no list deck may still draw reads the slot a step
  writes), every slot is emitted each frame with a stable id (`visible:
  false` for the spares), and dropped ring buffers are destroyed a few
  frames late;
- each slot is its own `VERTEX | STORAGE` buffer laid out `[x, y, z, 0, 0, 0]`
  (deck's line positions are float64, and WebGPU needs every attribute to
  start within its stride). They're handed to deck with a placeholder
  Float32Array `value` next to the buffer: without one, deck binds the low
  half as a constant attribute, which WebGPU can't do.

**`map/deck.js`** owns deck.gl's loading and one `MapboxOverlay` per mode
(`setDeckLayers(owner, layers, props)`, or `deckDevice(owner)` for a mode that writes its own GPU buffers). They're kept separate on purpose: an overlay
redraws all of its layers when any one changes, and the particles change
every frame. Its esm.sh imports pin `@deck.gl/core` through
`?deps=`, because otherwise a new core patch release gets loaded next to the
pinned one and deck refuses to run.
It also gives the map a small `map.transform` with just `elevation`, which
`@deck.gl/mapbox` reads while terrain is on and MapLibre 6 removed.

### Particle erosion (`plugins/erosion/`)

A plugin that `requires: ["flow"]`: a panel driving flow's service, which
holds its settings (`erosionState`). The speed and momentum sliders are
bound to flow's `state` too, through `ctx.slider`, which keeps both panels'
sliders in step. The terrain brushes (`brush.js`) hold the map's left
button through `ctx.clicks.capture({ touch: true })` while a tool is on,
so a stroke neither pans nor clicks through, one finger included (a
second finger ends the stroke and is MapLibre's pinch); the footprint is
a plugin layer at the `top` slot. Turned off, erosion commits what it has and the brush gives
the map its drags back. Terrain edits stay: they're the core's
(`setupTerrainEdits()` runs in `init()`).

Its settings apply while the panel's "Erode the terrain" box is ticked and the particles show (ticking it shows
them). Both particle steps carry a
per-particle speed and sediment (the GPU's in a `motion` vec4) as well as
the heading:
- **Interaction**: the field is binned ~`range` css px; each particle's
  speed is pulled toward *last* frame's bin mean (two halves of bins,
  swapped per frame, so no frame reads what it's writing).
- **Erosion**: impact = speed lost along the previous heading
  (`|v₀| − v₁·v̂₀`), eroding the cell one ahead, scaled by
  `1 / (1 + hardness·S / 5%)`. Deposits go where the particle is; all of it
  on ageing out or at an outlet; off the field it's lost. Nothing is
  applied under a building (the field's `building` mask, at commit), though
  a particle that loses speed at a wall still picks up the sediment.
- The erosion sums into a field-sized grid (CPU `Float32Array`; GPU fixed
  point via `atomicAdd`, read back by `takeErosion()`) that is committed every
  `interval` s and whenever the field moves: `addTerrainDelta()` then
  `rebuildFlowField()`.

The WGSL is at WebGPU's default **8 storage buffers per stage**: read-only
per-cell data shares one `aux` buffer and the bins + erosion grid share one
atomic `acc` buffer. Don't add a binding; pack into those.

Terrain edits themselves are the DEM service's (above).

### Wetness index (`plugins/twi/`)

A plugin: the topographic wetness index, TWI = ln(a / tan β), from the
map's DEM tiles. Its entry (`twi.catchments`) starts and stops the
computing. Three displays (`twiState.display`):

- **`catchment`**: one value (mean or median) per hydrofabric catchment,
  computed at a fixed resolution and kept (`compute.js`, `cache.js`,
  `paint.js`).
- **`zones`**: every cell binned within *its own* catchment (TOPMODEL's
  index classes): quantile by its mid-rank among the catchment's cells,
  equal steps over the catchment's own p1–p99, or the fixed range; edges
  outlined.
- **`cell`**: every cell's value in one set of bins.

The last two are a **view field** (`field.js`, `fieldpaint.js`) like the
flow particles': one mosaic over the view at a zoom tied to the map's
(`twiState.detail` below it), stepped down to `TWI_FIELD_MAX_CELLS`,
rebuilt after each move on a DEM worker of its own, all the land routed as
one (water: no data, or ≤ 0 m outside any catchment). Zoomed out it's an
approximation: coarser cells raise TWI, so only quantile bins compare
across zooms, and upslope area stops at the field's edge. Zones need the
divides tiles (from `TWI_ZONES_MIN_ZOOM`, once the tiles in view have
loaded); a catchment cut by the field's edge is ranked by its part inside.
The image is a canvas source + raster layer recoloured on the main thread,
so bins, method and colours never recompute; switching zones → cell reuses
the field.

- **The algorithm** (`worker/twi.js`, pure; `worker/twitask.js` has the
  `twi` and `field` DEM tasks, named by `ctx.url`). Water routes only among
  cells of one **route label**: each catchment on its own for the
  per-catchment values, all the land as one in the field. Pits are filled
  per label (`fillWithin`: Priority-Flood + ε with a binary heap, seeded
  from the label's boundary, **not** `drainageTree`, which floods from the
  box edge and treats ≤ 0 m as sea); area is spread to every lower
  same-label neighbour (Freeman's p = 1.1, Quinn's contour lengths) in Kahn
  order; tan β is the Horn gradient of the filled surface (the raw ground
  for neighbours of another label) floored at 0.001. So a catchment's value
  is independent of the box it was computed in (it doesn't count the main
  stem's upstream inflow), which is what lets per-catchment results from
  different views be cached side by side. Catchments are rasterized at
  cell centres, even-odd per polygon *piece* (pieces overlap in the tile
  buffers); one smaller than a cell takes its middle cell. Percentiles are
  exact (`segmentSort`).
- **Per-catchment planning** (`compute.js`): only catchments whose whole
  outline is known: map zoom ≥ `TWI_MIN_MAP_ZOOM` (the divides tiles'
  maxzoom, so no generalised outlines are saved), every divides tile in view
  loaded (`isSourceLoaded`), and the bbox inside the screen's footprint quad
  (pitched views' `visibleBox()` reaches off screen). Grouped into jobs of at
  most `TWI_JOB_SIDE`² cells (a bigger catchment alone, up to
  `TWI_JOB_MAX_CELLS`), nearest the centre first, on up to
  `TWI_MAX_WORKERS` DEM workers, one job each. A replan drops queued jobs,
  never running ones; `session` drops answers after a stop or resolution
  change; a worker that errors or passes `TWI_JOB_TIMEOUT_MS` is replaced
  (up to a few times). Results with failed tiles are shown and retried.
  Resolution is an absolute DEM zoom (each keeps its own results).
- **Kept** in `twiState.entries` and IndexedDB (its own database, keyed
  `version/res/id`; older versions are deleted on open, so bump
  `TWI_ALGORITHM_VERSION` when the computation changes). Terrain edits go
  with each job and field; an answer computed before the latest edit is
  dropped, catchments under an edit are recomputed, never saved. Buildings
  aren't burned in.
- **Painting** the catchments: `twi-fill` on the core `divides` source at
  `under-rivers`, a state painter with feature-state key `twi`, a `step`
  over breaks from every catchment at the resolution (`bins.js`:
  quantile, equal over p1–p99, or fixed; collapsed quantiles fall back to
  equal steps). The legend is `stepped` (Export draws solid blocks).
  Opacity is the `twi.catchments` style target.
- The `twi` setting is
  `display/res/stat/method/bins/colormap/reverse/detail/outline[/min/max]`.

### Flood mapping (`plugins/flood/`)

A plugin, with two entries, `flood.level` and `flood.run`; showing one
hides the other. The flat water level is a color-relief layer on the
hillshade's DEM (`FLOOD_LAYER`, at the `dem` slot) whose ramp is rewritten
as the level moves. Its reference pick holds the map's clicks through
`ctx.clicks.capture`, and its hover readout is an element the plugin puts
next to the map's tooltips. Its constants are the plugin's `constants.js`.

The loaded run's flood map: `fim.js` plans a box over the view at a DEM zoom
tied to the map's (`FIM_MIN_ZOOM`..`FIM_MAX_ZOOM`, stepped down to
`FIM_MAX_CELLS` and `FIM_MAX_SIDE`), collects every NWM flowline in the loaded
tiles (`querySourceFeatures`; an invisible `FIM_NWM_LOADER` layer keeps them
loading whatever the NWM toggle says) and sends a `hand` task
(`worker/handtask.js`) to **its own DEM worker** — not the particle field's,
which lives and dies with the flow panel — so it shares the mosaic, the
ancestor fallback and the terrain deltas. Above `HAND_PREVIEW_CELLS` the
task first replies with a half-resolution field (`preview: true`, z − 1,
from the same mosaic, so no extra tiles); the request stays pending for the
full one. `hand.js` burns the lines in (lowered `BURN_M`; higher
order wins a shared cell), routes with `drainageTree()` from `dem/route.js`
and walks its topological `order` backwards: a burned cell is its own
drainage, others copy their receiver's. It returns HAND + a per-cell reach
number, once per view. `drainageTree`'s flood uses an inlined bucket queue
(1/256 m bins) instead of a heap; it's memory-bound from there (cells are
visited in elevation order, all over the grid), so the GPU wouldn't help it.

Per timestep (`ctx.onTimeChange`, the subscription `setTimeIndex` fires)
each reach gets a stage (`stage.js`) against its
RouteLink compound channel (z = 1 / `ChSlp`), less the bankfull depth by
default: an NWM run's from flow ÷ velocity; an **ngen run's** from t-route's
`depth` (else flow ÷ velocity) on the reach's **outlet wb-N**, looked up in the
NextGen ↔ NWM crosswalk (`ngenCrosswalk()` in `data/networks.js`, parse-worker
task `crosswalk`, one 2.4 MB GET then IndexedDB; exactly one flowpath per
COMID is its outlet). The image is drawn by `gpupaint.js` (WebGL2: HAND
and reach numbers uploaded as textures once per field, the stages as a small
texture per step, depth + colour in a fragment shader) or, without WebGL2,
one CPU pass into a 2D canvas. Either canvas backs a runtime canvas source
(`FIM_SOURCE`, which `fim.js` adds itself and re-adds after a style switch,
and removes in `ctx.onOff`; a non-animated canvas uploads via `play();
pause()`). The flooded-area readout is counted on the CPU only
once the clock stops (`AREA_DELAY_MS`). The HAND field doesn't depend on the
run.

**Buildings** (the core's "Buildings in the terrain", DEM service above;
the flood plugin has no switch of its own and doesn't turn it on). The
buildings are in the DEM itself, so the flat level needs nothing: its
colour-relief layer is on the hillshade's (burned) tiles, so walls are
tinted up to the water line and a roof floods only once it's under. Its
readout, reference pick and slider span read `queryTerrainElevation`,
which gives a roof's height on a roof (the span can reach the tallest
roof in view). The run's map sends `buildingsFor()` the box with the
`hand` task (the tiles are loaded: it waited for idle), which burns them
into the mosaic (the preview rasterizes them at its own resolution, not
averaged), so water goes round buildings and a footprint's HAND is its
roof's; the image is draped on the same surface. Switching it rebuilds
the field.

### Winds aloft (`plugins/winds/`)

The first plugin. Open-Meteo hourly pressure-level winds for one point,
fetched straight from the browser (forecast API for recent days,
historical-forecast API back to 2021) and cached per point and days.
`windAt()` interpolates in time and height. Its right-click item ("Winds
aloft here") and the panel's map-centre button call its `showAt()`, which is
also its service (`peekPlugin("winds")`), with `fetch` and `windAt`.

### Annotations (`src/annotate/`, `ui/annotatepanel.js`)

Markers, text boxes, freehand, lines, arrows, rectangles, circles and
polygons, held as GeoJSON features (`annotate/store.js`) whose properties
carry their whole look, drawn by one GeoJSON source and a layer per kind
(`annotate/layers.js`). Being map layers, Export Image includes them. Every
undoable change goes through `commit()` (or `checkpoint()` then `touch()`
for a drag); the list and the new-mark style are in localStorage. Images
(markers per icon + colour, arrowheads, the stretchable text box) are drawn
on demand from their id (`annotate/icons.js`) through `map/images.js`:
MapLibre 6 takes **one** `setMissingStyleImageResolver`, so anything else
drawing images on demand registers there with `addImageResolver` rather
than replacing the resolver. A mark's `width` / `iconSize` / `textSize`
are in its `unit`: px, or a ground distance (m, km, ft, mi) that
`layers.js` turns into px per zoom (`zsize`: a stop per integer zoom, since
symbol sizes are packed per tile zoom). The selected mark gets resize
handles (`annotate/handles.js`, DOM over the map, outside the canvas
container) while a tool is on. While a tool is on, `annotate/tools.js` takes
left mousedown / click / dblclick on the canvas in the **capture phase on the
map container**, before MapLibre's handlers, so no other click handler fires
(drag tools also stop the pan). Collapsing the panel turns the tool off.

### Export image (`plugins/export/`)

A plugin. The area box is drawn through `ctx.clicks.capture` (so the drag
neither pans nor clicks what's under it), on layers at the `top` slot. The
legends are every visible one in `ui/legends.js`. The live map is resized to the output's pixel size and read back (see the
file header). The frame and grid are lines of constant x / y in a chosen
frame (`exportgrid.js`: lon/lat, DMS, Web Mercator, UTM in the area's
centre zone), drawn as sampled polylines so UTM's slant is true, labelled
where each crosses an edge. The north arrow, scale bar and legend are
`{ w, h, draw }` items stacked in their chosen corners.

### GeoPackages (`plugins/gpkg/`)

A plugin. A `.gpkg` dropped anywhere (`ctx.files.accept`, ahead of the run
upload zone) or browsed is read in the parse pool by its worker task
(`worker/gpkg.js`: sql.js + proj4 through `lib("gpkg")`), reprojected from
the file's own SRS. Each feature table is a GeoJSON source with fill / line
/ circle layers at the `under-rivers` slot. In the menu, each package is a
sub-group (`gpkg.<n>`, its eye the package's switch) with an entry per
table (`gpkg.<n>:<k>`, `persist: false`) and a `session` style target, so
nothing of a local file is saved or linked. Registering a target applies it,
which emits a change, so `syncEntries` folds nested calls into one.

### The timeline (`ui/timeline.js`, `ui/timelinedock.js`, `ui/playback.js`)

The one transport, docked along the map's bottom and hidden until a layer with a
clock is loaded. No panel has its own playback. A mode registers a function
returning its tracks (`registerTimelineTracks`; the descriptor is documented
at the top of `ui/timeline.js`, including `visible()` / `setVisible()` for the
row's eye, and `trackVisibilityChanged()` for a change made elsewhere), calls `syncTimeline()`
when they change, and `trackMoved(key, i)` when its own clock moves, so a seek
from the hydrograph brings the rest along. A new mode with a
clock needs nothing else.

- **One playhead, epoch ms; each layer keeps its own clock.** A following track
  (`seek`) goes to its step nearest the playhead. `timeline.js` imports nothing,
  so modules that own a clock can import it freely.
- **Play and step go by steps, not time**: to the next step of *any* following
  layer. So the finest layer sets the pace, a gap between layers takes no time,
  and `state.playSpeed` is steps per second.
- **A layer the playhead has left holds its nearest step**, its row marked
  "held". It isn't hidden, so its eye has one meaning.
- **Loading a layer outside the playhead pulls the playhead to its start.**
- **NEXRAD doesn't follow** (`pick` instead of `seek`): each scan is a download.
  Its row shows ticks for the listed scans; a click loads one.
- A run with no reference time (`relative`) starts where the dated layers do, or
  the axis reads T+ hours if there are none.
- The dock's height is `--tl-h` on the root, and everything anchored to the map's
  bottom (hydrograph dock, info card, sim buttons, MapLibre's corner
  controls) stands on it. The run's clip draws its basin total per timestep.

The live sim isn't on it: its clock has no dates. It does move the forcing clock
in rain mode, and the playhead follows that.

### Changing the timestep, and the active dataset

Two rules that keep the wiring from sprawling:

- **`setTimeIndex(i)` in `ui/time.js` is the only way to seek a run.** It owns
  the repaint and tells the timeline. Don't re-inline that sequence.
  `updateFeatureStates()` already ends in `refreshTooltip()`, so callers must
  not call it again.
- **`data/loader.js` announces the active run; it doesn't drive the DOM.**
  `promote()` sets `state.data` and calls `emitActiveDatasetChange({ data, fitView })`
  (`data/sources.js`); `map/init.js` subscribes panels, paint, gages and the
  timeline. To react to a run loading or clearing, add a subscriber in the module
  that owns that DOM — don't add a line to `promote()`. Dataset-level rules (e.g.
  a diff using signed scales and its own colour-map choice) live as properties
  on the dataset and are read by the module that owns the control.
