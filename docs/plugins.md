# Plugin spec (draft)

Status: **draft**, subject to change. Written against `aca11e5`; migration
steps 0–3 are done (see *Migration*). This describes how the viewer's optional modes become
plugins that can be enabled individually, and what the host has to provide
so they stop importing each other.

Several pieces this spec needs already exist in some form, and the spec
builds on them rather than replacing them:

- the **timeline** (`ui/timeline.js`, `ui/timelinedock.js`): track
  providers, one playhead, `seek` vs `pick`;
- the **panel menu** (`ui/panelsettings.js`): show/hide and reorder sidebar
  panels;
- the **style editor** (`map/mapstyles.js`, `ui/stylepanel.js`): declarative
  style targets, saved as differences from the defaults, re-applied on every
  style load;
- **per-owner map credits** (`map/credits.js`);
- the **layer toggles' URL rule** (`map/layerprefs.js`): URL, then saved,
  then default.

One existing piece is replaced:

- the **panel-icon layer switches** (`ui/panellayers.js`) become the layers
  menu.

## Goals

- Every optional mode lives in its own folder: code, panel markup, CSS,
  constants, settings and worker tasks.
- A plugin can be left out (not loaded at all) without breaking the app or
  any other plugin, except the ones that declare it as required.
- No plugin imports another plugin's modules. Cross-plugin features go
  through **services** the host hands out, or through **shared core
  libraries** for code that several modes use (DEM mosaics, HDF5 range
  reads, name matching).
- The core never imports a plugin. Places where the core currently reaches
  into a mode (click priority, the right-click menu, search, the hover
  tooltip, the hydrograph's rain and forcing strips and NWM retrospective
  section, the style editor's HUC targets, file drops, the export's legend,
  the flowpaths paint, the forcing plot's share of the dock) become **extension points** the plugins
  register with.
- **What's drawn is controlled in one place**:
  - time-series data on the **timeline**, with an eye per row;
  - everything else in the **layers menu** at the map's bottom left, with an
    eye per layer;
  - the panel title icons stop being switches.
- **Sidebar panels are settings only**: collapsing a panel no longer
  starts, stops or hides anything.
- Plugins can add data to the **hydrograph** and embed the **variable
  control** (variable, scale, colours, range, legend, statistics) in their
  own panels.
- Links carry the plugins and their state. A link that doesn't specify
  something falls back to what this user normally has, and opening a link
  never overwrites those saved settings.
- Plugins can add their layers to the **style editor**.
- Leave room for **dragging a track's time window** on the timeline to
  fetch more data (see *Reserved for later*). The style editor exists now
  as the Map Styles panel; *Style targets* covers how plugins plug into it,
  the per-layer style window, and the Legend panel that later replaces it.
- No build step: plain ES modules over HTTP, as served by GitHub Pages.

## Non-goals (for now)

- **Third-party plugins.** Plugins live in this repo and are trusted; there
  is no sandbox and no stable versioned API.
- **Lazy loading on first use.** Enabled plugins load at boot (as
  everything does today). Their heavy internals keep lazy-loading as they
  already do (deck.gl, CDN decoders, wasm, icechunk/zarrita). The
  manifest/setup split below leaves room for loading on first use later.
- **Unloading at runtime.** A plugin is enabled or not for a page load.
  Hiding its layers undoes *showing* them, not setup. Disabling a plugin
  hides its panel, layers and tracks at once, and unloads it on the next
  page load.
- **The single-file `build.sh` output** is best effort. Each plugin worker
  needs a line there, as any new worker does now. Per-plugin HTML/CSS
  fetches would have to be inlined for it; that's not designed here.
  GitHub Pages serving the repo as-is is the deployment target.

## What stays core

The host is the run viewer:

- **The map.**
  - map creation, the hydrofabric style (`map/basemap-style.js`) and its
    slots;
  - the terrain and hillshade sources;
  - credits;
  - **both reach networks** (`REACH_SETS`): hydrofabric flowpaths and NWM
    flowlines, with their hover/click and the `grid` set qkrig uses. A run
    names its network, and several plugins (NWM, flood, sim) need one.
- **The run pipeline.**
  - the S3 browser (including qkrig days and their file picker) and the
    upload/diff panel;
  - the **Run** panel: today's Dataset Info and Display Variable panels,
    rebuilt on the variable control;
  - flow units (`units.js`) and the colour range over the view
    (`map/viewrange.js`);
  - the hydrograph (including its measure tool), the run's gages, and
    `data/usgs.js` (NWIS observations).
- **Controls.**
  - the **timeline** and playback;
  - the **layers menu**;
  - the **panel menu** (with plugin enabling folded in; see *The panel
    menu*);
  - search, the right-click menu and the hover tooltip, as hosts that take
    providers;
  - the **style editor** (the Map Styles panel, later the Legend panel,
    plus the style window), as a host that takes style targets;
  - the window-wide **file drop**, as a host that routes files to whoever
    accepts them;
  - the upstream highlight.
- **Shared libraries.**
  - `config.js` (shared constants only), `state.js` (the run's state and
    `map` only);
  - `color/*`, `data/access.js`, `map/statepainter.js`, `map/deck.js`;
  - `ui/dom.js`, `ui/sliders.js`, `ui/colormap.js`;
  - `ui/variablecontrol.js`, `ui/timeplot.js`;
  - `s3/client.js`, the parse worker pool;
  - `map/images.js`, the map's one missing-image resolver, which modules
    drawing images on demand (the run's gage icon, annotations) register
    with.
- **New shared libraries**, extracted because more than one mode uses them
  (see *Shared libraries to extract*):
  - the DEM service;
  - HDF5 range reads;
  - name matching;
  - the ngen ↔ NWM crosswalk.
- **Settings and links**: the URL/storage store and the Share popover.
- the plugin host itself (`src/plugins/host.js`).

## Plugin inventory

| Plugin | From | Needs | Draws |
|---|---|---|---|
| `nwm` | `src/plugins/nwm/` (was `ui/nwmpanel.js`, `ui/retrohydro.js`, `data/nwm.js`, `data/retro.js`, `workers/retro.js`) | — | Loads runs (onto the core NWM network); hydrograph provider: retrospective series. |
| `rain` | `src/plugins/rain/` (was `src/rain/`), `data/rain.js`, `workers/rain.js`, `ui/rainpanel.js` | — | Track: rainfall (cells or catchment means); hydrograph provider: rain strip; hover section; map credit. |
| `forcing` | `src/plugins/forcing/` (was `src/forcing/`, `ui/forcingpanel.js`, `workers/forcing.js`) | — | Track: forcings on the catchments (with a wave); hover section; hydrograph provider: forcing plots (precipitation shares `"rain"`). The biggest service provider. |
| `usgs` | ✅ `plugins/usgs/` (was `data/usgscatalog.js`, `data/usgsdams*`, `data/networkgages*`, `map/usgssites.js`, `map/usgsdensity.js`, `ui/usgspanel.js`, `workers/usgscatalog.js`) | — | Layers: sites, site labels, density. Search provider. Provides catalog lookups to the core's gage tooltip. |
| `huc` | ✅ `plugins/huc/` (was `map/huc.js`, `ui/hucpanel.js`, `data/hucindex.js`, `workers/hucindex.js`) | — | Layers: one per HUC level; hover section; search provider; style targets (one per level, moving out of `mapstyles.js`). |
| `winds` | ✅ `plugins/winds/` (was `src/winds/`, `ui/windspanel.js`) | — | Layer: the point marker. `compass()` is `winds/compass.js` (moved from `nexrad/birds.js` in Migration 0). |
| `flood` | ✅ `plugins/flood/` (was `ui/floodpanel.js`, `src/fim/`, FLOOD_LAYER) | — | Layers: flat water level; flood map from the loaded run (uses the DEM service, the NWM network and the crosswalk, all core). |
| `flow` | ✅ `plugins/flow/` (was `src/flow/` minus the DEM service, `ui/flowpanel.js`) | — | Layers: particles, debug overlay. Owns `flowState` **and** `erosionState` (particles.js reads both). |
| `erosion` | ✅ `plugins/erosion/` (was `ui/erosionpanel.js`, `flow/brush.js`) | requires `flow` | Layer: brush footprint. A panel otherwise, driving `flow`'s service. |
| `nexrad` | ✅ `plugins/nexrad/` (was `src/nexrad/`, `ui/nexradpanel.js`, `workers/nexrad.js`, `bzip2.js`) | — | Layer: station dots (an ordinary entry, off by default); one track per radar (`pick`, not `seek`). No cross-plugin deps (bird mode was removed in Migration 0). |
| `sim` | ✅ `plugins/sim/` (was `src/sim/`; `vendor/mc_route` stays) | optional `forcing` | Layer: simulated flow (not a track: its clock has no dates). Rain mode turns off without `forcing`. Claims the flowpaths paint. |
| `gpkg` | ✅ `plugins/gpkg/` (was `map/gpkg.js`, `ui/gpkgpanel.js`, `workers/gpkg.js`) | — | Dynamic layers: one group per uploaded package, one entry per feature table; style targets per table (this session only); accepts `.gpkg` drops. |
| `export` | ✅ `plugins/export/` (was `map/export.js`, `map/exportgrid.js`, `ui/exportpanel.js`) | — | Layer: the export area box. Renders the map to PNG with the visible layers' legends. Draws its box through a click capture. |
| `annotate` | `src/annotate/`, `ui/annotatepanel.js` | — | Layer: the annotations (one entry). Its tools take the map's clicks and drags through a capture (they do it by hand today, in the capture phase on the map container). Images through the core's image resolver. Export includes it for free, being map layers. |

qkrig isn't a plugin. It loads through the S3 browser and the core parsers
as an ordinary run (or a `grid` run), so it's part of the run pipeline.

## Shared libraries to extract

These are cross-mode imports today. They're shared code, not a service any
one plugin owns, so they move into core:

| Today | Used by | Becomes |
|---|---|---|
| `flow/flow.worker.js` (tile fetch, LRU, ancestor fill, `buildMosaic`), `flow/demio.js`, `flow/terrain.js` + `terrain.worker.js` (terrain edits, `flowdem://`), `data/workers/flowroute.js` (`drainageTree`) | flow particles, flood's HAND field, erosion | **`src/dem/`**: one DEM worker script that owns the tile cache, mosaics, terrain deltas and Priority-Flood routing (an instance per user, so one's routing doesn't block another's). It takes task modules from plugins: flow's field packing, flood's `hand`. Terrain edits are core state that any plugin may read (flood) or write (erosion, through `flow`). |
| `data/workers/hdf5layout.js`, `rangeFetcher` (in `workers/forcing.js`), `planRuns` | forcing, NWM | `data/workers/hdf5.js` + `data/workers/ranges.js` |
| `matchScore` (`data/usgscatalog.js`), `compact`/`nameWords` (`workers/usgscatalog.js`) | USGS, HUC search | `data/namematch.js` (main thread and worker) |
| `ngenCrosswalk()`, `nwmFeatureTable()` (`data/nwm.js`), `workers/crosswalk.js` | flood (ngen FIM), NWM retrospective, later diffs | `data/networks.js`: facts about the two core networks |
| `catchmentAt` (`forcing/viewport.js`) | context menu, forcing, sim | a core divides query (`map/divides.js`) |

## Folder layout

```
src/plugins/
  host.js              the plugin host (boot, ctx, extension points)
  index.js             the default list, in sidebar order
  rain/
    index.js           manifest (default export)
    plugin.js          setup(ctx); may be the same file as index.js for small plugins
    panel.html         the panel body's markup (fetched at boot; not a JS template)
    panel.css          optional
    config.js          the plugin's own constants (RAIN_* out of src/config.js)
    state.js           the plugin's settings object (rainState out of src/state.js)
    worker/…           worker-side modules (pure, as data/workers/** are today)
```

Within a plugin, the dependency rules match the core's: the plugin's
`state.js` and `config.js` are leaves, and worker-side modules import only
`src/config.js`, core worker libraries and the plugin's own `config.js`.

**Import rule**, checkable with grep:

- `src/plugins/<a>/**` may import `src/**` outside `src/plugins/`, and its
  own folder. Never `src/plugins/<b>/`.
- nothing outside `src/plugins/` imports from `src/plugins/<x>/`
  (`host.js` and `index.js` excepted).

## The manifest

```js
// src/plugins/rain/index.js
export default {
  id: "rain",                // URL key prefix, element-id prefix, status prefix, CSS scope
  title: "Rainfall",
  description: "MRMS, IMERG and CHIRPS rainfall from dynamical.org",   // the panel menu
  icon: `<svg …>…</svg>`,    // the panel title and the layers-menu group (decoration only)
  requires: [],              // plugin ids that must be enabled; set up first
  optional: [],              // used if enabled; set up first if present
  panel: "panel.html",       // relative to the plugin's folder; null for no sidebar panel
  css: "panel.css",          // optional
  setup: () => import("./plugin.js"),                 // module whose default is setup(ctx)
  workerTasks: { rainTile: "worker/rain.js" },  // optional
};
```

Paths are relative to the plugin's folder and resolved by the host, so the
single-file build only copies them next to the page (`dist/<id>/`); a
`URL` object is taken as is.

`setup(ctx)` runs once at boot, after its `requires`/`optional` plugins
have been set up. It registers the plugin's layers, tracks and providers,
binds its panel, and returns its service, if any:

```js
export default function setup(ctx) {
  ctx.time.tracks(() => …);                 // see Timeline
  ctx.hydrograph.addProvider({ … });        // see Hydrograph
  return { service: {} };                   // what ctx.use("rain") returns
}
```

## Lifecycle

### Boot

1. The settings store resolves every URL component (see *URL, saved
   settings and sharing*), so the plugin list and the visible layers are
   known before anything is built.
2. The core creates the map (as `map/init.js` does today).
3. The host imports the manifests of the enabled plugins in parallel.
4. It drops plugins whose `requires` aren't all enabled (console warning),
   then orders the rest topologically. A cycle is an error.
5. For each plugin it builds the panel shell (title, icon, collapse toggle,
   `.panel-body`, `data-url-key = id`), fetches `panel.html` into the body,
   and adds `panel.css` as a `<link>`. This is the markup that currently
   sits in `index.html`. Markup stays in HTML files (editor support) at the
   cost of one request per plugin at boot; the fetches run in parallel.
   The panel menu then applies the saved order and hidden set to core and
   plugin panels alike.
6. It calls `setup(ctx)` for each plugin in dependency order.
7. Once the style has loaded, it **shows** every layer entry that the store
   says is visible. Tracks show once there's something to show (see
   *Timeline*). So no plugin needs its own "style not ready yet, wait for
   `styledata`" workaround (flood has one today).

### Panels are settings, visibility is separate

Today a panel's title does two jobs:
- **Opening or collapsing it** starts or stops some modes. Flow particles,
  erosion and the flood map start when the panel opens and stop when it
  collapses. The hover tooltip only shows forcing, rain and HUC values
  while their panel is open.
- **Its icon** (`ui/panellayers.js`, `registerPanelLayer`) glows while the
  panel's layer shows, and a click toggles the layer. The timeline's eye
  buttons call the same switch.

Both go:

- **A panel's collapse state is UI only.** Collapsing flow's panel doesn't
  stop the particles, and collapsing forcing's doesn't hide its hover
  section. It's still a URL component (`open`), so a link can point someone
  at the right settings.
- **The title icon is decoration.** `ui/panellayers.js` is deleted.
- **Visibility belongs to layer entries and tracks.**
  - A *layer entry* is something drawn without a time axis. It's a row in
    the layers menu with an eye.
  - A *track* is time-series data. It's a row on the timeline, and its eye
    is its own.
  - `registerPanelLayer`'s callbacks map over: `isShowing` → `visible`,
    `toggle` → `show`/`hide`, and `canToggle` → `available`. `stop` goes,
    because hiding a panel in the panel menu no longer has to stop
    anything.
- A plugin can have several entries (HUC: one per level; USGS: sites,
  labels, density) or none (erosion's panel works on `flow`'s particles).
- **Code-driven changes.**
  - Showing something from code goes through its handle: winds' `showAt()`
    shows its marker, erosion asks `flow` to show its particles, and NWM's
    viewport load turns the NWM network on (today `setNwmVisible`, which
    doesn't save).
  - `ctx.open(id)` still exists, to expand a panel so its settings are in
    view.

How each mode moves over:
- **flood**: two entries, the flat level and the run's flood map. Opening
  the panel used to turn terrain on and tilt the camera; that moves to the
  flat level's `show`.
- **flow**: the particles entry starts and stops them.
- **forcing**: a track. It's hidden by **opacity**, not `visibility`,
  because `FORCING_LAYER` must stay rendered for catchment clicks and
  viewport queries. The track's `hide` keeps doing exactly that.
- **rain**: a track, hidden by opacity likewise.
- **NEXRAD**: station dots become an ordinary entry, off until turned on
  (`default: false`), with no special rule tied to the radar rows. Each
  radar is a track as today.
- **HUC**: today its title icon hides all levels and restores the same set.
  Each level becomes its own entry under a "HUC" group, and the group's
  header eye does what the icon did.
- **sim**: its entry's eye hides the colouring. Start and stop stay in its
  panel and the on-map buttons; today's icon only stops it, since starting
  clears the loaded run.
- **the run**: covered by its timeline track's eye, which replaces
  `registerPanelLayer("dataPanel", …)`.

## The `ctx` object

Everything a plugin gets from the host. Core library modules can still be
imported directly; `ctx` covers what is per-plugin or arbitrated.

### Basics

| Member | Replaces |
|---|---|
| `ctx.id`, `ctx.root` (panel element), `ctx.body` (`.panel-body`) | `$("rainPanel")` |
| `ctx.$(id)` | the per-file `const $ = (id) => document.getElementById(id)` |
| `ctx.map` | `import { map } from "../state.js"` |
| `ctx.status(kind, text)` | `setStatus(kind, text, "rain")` (the host finds `#<id>StatusDot`/`Text`) |
| `ctx.slider(settings, elId, key, fmt, apply)` | `bindSlider(...)`. Unchanged semantics, including peers across panels (erosion binds `flow`'s speed/momentum) |
| `ctx.open(id)`, `ctx.isOpen(id)` | `.click()`ing another panel's title |
| `ctx.credit(credit \| null)` | `setMapCredit(owner, credit)`, bound to the plugin |
| `ctx.ui.variableControl(opts)` | each panel's own legend / scale / colour-map markup (see *Variable control*) |
| `ctx.setting(spec)` | a URL component the plugin owns, and the `setUrlParam` calls panels make now (`nwm=`) |
| `ctx.storage` | a localStorage wrapper namespaced to the plugin, for things that never go in a link (caches, UI niceties) |

Element ids stay global and must start with the plugin id (`rain…`,
`nexrad…`), as they mostly do already, so `ctx.$` is just
`getElementById`. Some plugins have elements outside the panel (map
buttons, hydrograph sections), and global ids keep those simple.

### Map listeners

```js
ctx.onMap("moveend", fn);                   // for the page's life
ctx.onMap("mousemove", LAYER_ID, fn);       // layer-scoped form
entry.whileShown.onMap("idle", fn);         // added on show, removed on hide
entry.whileShown.on(document, "keydown", fn);
ctx.whenStyleReady(fn);                     // now if loaded, else on the first `load`
ctx.onDataset(fn);                          // the active run changed
```

`entry` is a layer entry or track handle. Everything `show` turns on,
`hide` must turn off; listeners registered through `whileShown` are
removed automatically.

This replaces the listeners `map/init.js` registers on behalf of plugins
(forcing's `sourcedata` tile hook and idle invalidation, sim's `moveend`
rebuild, rain's divides tiles). Each plugin registers its own, and
`init.js` loses those imports. `map.on("idle")` with a `cameraMoved` gate
becomes a host-provided event, `ctx.onMap("settled", fn)`, because the run
painter, forcing and the view colour range all need it.

### Map layers: slots

These are the MapLibre layers and sources a plugin adds, which aren't the
same thing as layer *entries* (one entry can drive several MapLibre layers:
a HUC level is a line plus an invisible fill).

Plugins can't name another layer as `beforeId` without knowing the core's
style, so the host style gets **slot layers**: empty, invisible layers that
mark a depth.

| Slot | Position in today's style | Used by |
|---|---|---|
| `dem` | start of the hydrofabric layers | flood (`FLOOD_LAYER`, the FIM canvas) |
| `under-rivers` | before the first reach network | forcing fill, rain cells and catchment means, VPU outline |
| `over-catchments` | after `upstream-divides` | `forcing-selected`, the hover outline |
| `boundaries` | above catchments, below gages | HUC lines and fills |
| `points` | before `conus_gages_glow` | USGS sites and density, NEXRAD sites |
| `point-labels` | before `SEARCH_POINT_LAYER` | USGS site labels |
| `top` | the end | brushes, debug overlays |

```js
ctx.layers.add(layerSpec, "under-rivers");  // after style load; queued if earlier
ctx.layers.addSource(id, sourceSpec);
ctx.layers.remove(id);
```

- **Moving layers out of `basemap-style.js`.** Plugin layers leave it,
  added at runtime instead.
- **Re-adding after a style change.** The host re-adds every plugin layer
  and source after a style change, as FIM's canvas source already does for
  itself. A basemap picker in the style editor would rely on this.
- **Ids.** Layer and source ids start with the plugin id.
- **Divides feature-state.** It's shared: forcing paints the `value` key
  and rain the `rain` key on the same features. A plugin painting
  feature-state on a core source must use its own key (its id).

### deck.gl

`ctx.deck.setLayers(layers, props)`, `ctx.deck.device(props)` and
`ctx.deck.setTooltip(fn)` are `map/deck.js` bound to `owner = ctx.id`. The
one-overlay-per-owner design already does what plugins need.

### Workers

The shared parse pool stays, but its `if (type === …)` chain stops listing
plugin tasks. Its lazy CDN loaders (jsfive, hyparquet, icechunk-js,
zarrita, zstddec) become a shared `lib(name)` the task modules ask for:

```js
// manifest
workerTasks: { rainTile: "worker/rain.js" },

// plugin
const result = await ctx.worker.run("rainTile", message, transfer);
```

- **How a task runs.** The host sends
  `{ type: "plugin", module: <url>, task: "rainTile", … }`. The worker
  `import()`s the module once (cached by URL) and calls its exported
  `rainTile(message, { lib })`.
- **Task module rules** are today's: pure, with no DOM, no map and no
  `state.js`.
- **The DEM worker** (see *Shared libraries*) takes plugin task modules the
  same way: `ctx.dem.run("hand", …)`.
- **Plugin-owned workers.** A plugin that needs its own worker (sim: it
  owns the wasm `Network`) keeps one, made with
  `new Worker(new URL(..., import.meta.url), { type: "module" })`.

## Layers menu (`ctx.layers.entry`)

A floating menu at the map's **bottom left**, standing on the timeline
(`--tl-h`) as the other bottom-anchored controls do. Collapsed, it's a
single layers icon. Expanded, it lists every non-time-series layer entry
grouped by owner, each row with an eye:

```
Layers
  Base map      [eye] Terrain     [eye] Hillshade
  Networks      [eye] NextGen flowpaths  [eye] NWM flowlines  [eye] Catchments
  Gages         [eye] Run gages   [eye] Gage labels
  GeoPackages
    [eye] basins.gpkg   [eye] huc10 [gear]  [eye] outlets [gear]
  USGS          [eye] Sites       [eye] Site labels  [eye] Density
  HUC     [eye] [eye] HUC2 [eye] HUC4 … [eye] HUC12
  Flood         [eye] Water level [eye] Flood map (run)
  Flow          [eye] Particles   [eye] Debug overlay
  NEXRAD        [eye] Stations
  Sim           [eye] Simulated flow
```

```js
const particles = ctx.layers.entry({
  id: "particles",                 // URL key "<plugin>.<id>" ("flow.particles")
  label: "Particles",
  group: undefined,                // optional sub-group with its own header eye (HUC levels)
  default: false,                  // visible on a first visit
  show() {},                       // start drawing (may be async; the eye shows a spinner)
  hide() {},                       // stop drawing and release what show() took
  available: () => true,           // false greys the row out, with `hint` as its tooltip
  hint: "",                        // e.g. "Load a run first" for the flood map
  style: undefined,                // a style target key, or an inline target (see Style targets)
  persist: true,                   // false: not in layers= and not saved (session-only data)
});
particles.remove();                // dynamic entries (a GeoPackage table removed)

particles.visible;                 // current state
particles.set(true);               // from code: recorded with note(), not saved
particles.onChange(fn);
```

- **The core's entries** replace today's map buttons and `LAYER_DEFAULTS`:
  terrain, hillshade, flowpaths, NWM, catchments, gages, labels. Their URL
  keys stay as they are, so existing `layers=` links keep working. Plugin
  keys that already exist (`density`, `huc2`…`huc12`) are read as aliases
  of their new keys (`usgs.density`, `huc.huc2`).
- **Clicking an eye** is an app change: it's written to the URL and saved.
  Showing an entry from code (the context menu's upstream highlight
  turning catchments on, flood turning terrain on, NWM's load turning its
  network on) goes through `note()`, as `noteLayer()` does today.
- **Groups** follow the panel menu's order. The core groups come first.
- **Dynamic entries.** Entries can come and go at runtime. GeoPackage
  makes one sub-group per uploaded package, whose header eye is the
  package's switch (`setGpkgVisible`). It adds one entry per feature table
  (`setGpkgLayerVisible`), and `entry.remove()` drops them when the
  package is removed. A table shows while both it and its package are on,
  as now. Entries made with `persist: false` stay out of `layers=` and
  aren't saved, because a local file can't be in a link. GeoPackage
  entries are all `persist: false`.
- **Style gear.** A row whose entry has a style target (see *Style
  targets*) gets a gear that opens that target's controls in the style
  window, centred on the screen.
- **An entry is not a track.** Time-series data is shown and hidden from its
  timeline row, never from this menu. When a run is loaded, the network
  entry shows or hides the lines themselves, and the run's timeline row
  shows or hides the run's colouring on them.

## Timeline (`ctx.time`)

The timeline exists (`ui/timeline.js`, `ui/timelinedock.js`) and already
has the right model:
- one playhead in epoch ms;
- each layer keeps its own clock;
- `seek` tracks follow the playhead, and `pick` tracks (NEXRAD) only move
  when a step is clicked;
- play steps to the next step of any following layer;
- a layer the playhead has left holds its nearest step;
- relative runs are handled.

Plugins get it through `ctx`, with two changes: the eye belongs to the
track, and the reserved fields below.

```js
ctx.time.tracks(() => [{            // registerTimelineTracks: a provider, re-called on sync()
  key: "rain",                      // also the URL key "<plugin>.<key>" for visibility
  label, detail, color,             // as today
  times,                            // as today: epoch ms (or seconds with relative: true)
  index: () => i,
  seek: (i) => {},                  // or pick: (i) => {}, as today
  wave: () => ({ values, min, max }),
  visible: () => bool,              // replaces `panel`: the eye reads this…
  setVisible: (on) => {},           // …and calls this (an app change; saved by the host)
  window: undefined,                // reserved: extendable time window
  style: undefined,                 // a style target key (see Style targets)
}]);
ctx.time.sync();                    // syncTimeline()
ctx.time.moved(key, i);             // trackMoved(): the plugin's own clock moved
ctx.time.now();                     // playheadTime()
ctx.time.onChange(fn);              // onTimelineChange
ctx.time.redraw();                  // redrawTimeline(): a track's wave changed (forcing rows landed)
```

- **The eye.** `panel` (a `registerPanelLayer` id) is replaced by
  `visible`/`setVisible`. The track owns its visibility. The host records
  it in `layers=` as for entries, and the timeline dock draws the eye.
- **Own clocks.** Each mode's own seek function stays the only way to
  seek it (`setTimeIndex`, `setForcingTimeIndex`, `setRainTimeIndex`), as
  now. `ctx.time.moved` is `trackMoved`.
- **sim.** It isn't on the timeline, since its clock has no dates. In rain
  mode it still moves the forcing clock, and the playhead follows that, as
  now.

## Style targets (`ctx.style`)

The Map Styles panel (`ui/stylepanel.js`) is already the style editor. Its
targets (`STYLE_TARGETS` in `map/mapstyles.js`) are declarative: a key, a
label, an optional hint, controls with defaults, and `apply(values)`.
Values are saved as differences from the defaults, so a changed default
still reaches everyone who never touched that control. They're re-applied
on every `style.load`. GeoPackage tables are styled the same way, per
session.

That shape stays and becomes a registry:

```js
ctx.style.target({
  key: "huc2",                       // saved as "<plugin>.<key>"; core keys stay bare
  label: "HUC2 · Region",
  hint: undefined,
  props: {                           // today's control specs
    color: { type: "color", label: "Colour", def: "#…" },
    width: { type: "range", label: "Width", def: 1.5, min: 0.25, max: 8, step: 0.25 },
    opacity: { type: "range", label: "Opacity", def: 0.85, min: 0, max: 1, step: 0.05 },
  },
  apply(values) {},                  // paint them; must be safe to call again after a style load
  session: false,                    // true: not saved (GeoPackage tables)
});                                  // returns a handle with remove(), for session targets
```

- **Ownership.** Core keeps the reach networks and catchment outlines. The
  HUC levels move to `huc`, and GeoPackage tables to `gpkg`, registered as
  their packages load.
- **Composition with paint owners.** Styling a layer that something else
  repaints has to compose, as `setFlowpathCustom` does. The user's colour
  applies only to the plain line, and the width is a multiplier on
  whatever a run or the sim writes, because every writer goes through
  `setFlowpathPaint`. Any shared layer a plugin paints follows the same
  rule: the style target sets a modifier, and the paint owner's writes pass
  through it.
- **The style window.** A layers-menu row (or timeline row) whose entry
  names a target (`style: "huc2"`) gets a gear. It opens just that
  target's controls in a **floating window centred on the screen**, not a
  popover by the row. The window doesn't block the map, so edits show
  live; × or Esc closes it, and opening another target's replaces it.
- **Where it shows, for now.** The Map Styles panel keeps listing every
  target, grouped by owner, as it does now. The panel and the window are
  two views of one registry.
- **Then a legend panel.** Once every target is reachable from a gear,
  the Map Styles panel is replaced by a **Legend** panel: a map key of the
  visible layers (see *Legends*). Each legend entry with a style target
  has an edit icon (a pencil) that opens the same style window.
- **Candidates to become targets**, out of their panels:
  - flow's width and opacity;
  - NEXRAD's point size, opacity and fade;
  - forcing and rain fill opacity.

  Until they move, keep pure appearance settings grouped together in each
  plugin's settings object.
- **Data display stays in the data panels.** Colour map, scale and colour
  range are part of reading the data, not of styling a layer, so they stay
  in the panel that owns the data (the variable control in the Run,
  forcing and other panels; flow's colour map in its panel). They never
  become style targets.
- **Basemap.** A basemap picker (a global target) would rely on slots,
  plugin layers and style targets all being re-applied after `setStyle`.
  Targets already are; *Map layers: slots* covers the rest.
- **Personal unless shared on purpose.** Styles are saved to localStorage
  and normally stay out of links. The Share popover offers a `styles`
  component (only the non-default values), always unticked until the user
  ticks it for that link (see *The Share popover*). A link that carries
  `styles=` applies them for that visit only; like any URL value, they're
  never written into the receiver's saved styles. Session targets
  (GeoPackage tables) are never included.

## Reserved for later

This isn't part of this spec's first implementation, but the shapes above
leave room for it, so adding it shouldn't need changes in every plugin.

### Extending a track's time window

Dragging either end of a track's clip on the timeline to cover more time,
with the plugin fetching the extra data.

- **The hook.** A track's `window` field, reserved now:

  ```js
  window: {
    current: [startMs, endMs],         // what's loaded
    available: [minMs, maxMs] | null,  // how far it could go, if known
    estimate: async ([startMs, endMs]) => bytes,   // for the confirm, as every loader has
    extend: async ([startMs, endMs], { signal, onProgress }) => {},  // fetch, then sync()
  },
  ```

- **Behaviour.**
  - The dock draws drag handles only on tracks whose `window.extend` is
    set.
  - While dragging, the clip shows the new span and the estimated download
    (`estimate`).
  - Dropping a handle calls `extend`, after a confirm above the plugin's
    threshold. The repo's rule is to estimate before any big load on the
    slow connection.
  - Progress shows on the clip. Another drag aborts the previous one
    through `signal`.
- **Requirement on tracks now.** A track's `times` may grow at either end
  between syncs, and the dock must keep the playhead on the same instant.
  Stores holding per-step data must be able to grow along time:
  - The forcing store grows by catchment (doubling matrices), not by time.
  - Rain frames are a list (`frames[t]`), so they can grow.
  - A run's matrices are fixed-size, so extending a run would mean a merge
    like the CONUS one.
- **Candidates:**
  - rain (it already loads a chosen window);
  - forcings (adjacent cycles);
  - NEXRAD (earlier or later scans);
  - NWM runs (adjacent cycles);
  - qkrig days.
- **Hydrograph windows.** The hydrograph's own load windows (NWM
  retrospective, rain at a point) are the same idea on the chart's axis.
  The hydrograph providers below take the same `window` shape, so a drag
  there can come later too.

## URL, saved settings and sharing

`map/layerprefs.js` already has the behaviour wanted everywhere: the URL
wins if it has the key, else the last-used value in localStorage, else the
default. Every change is written to the URL, but only a change made in the
app is saved. This generalises it into one store (`ui/settings.js`) that
every link-able piece of state goes through.

### Components

A **component** is one named, separately shareable piece of state:

```js
const cycle = ctx.setting({
  key: "nwm",                       // query param (as today's nwm=)
  label: "NWM forecast",            // the Share popover's checkbox
  default: null,
  encode: (v) => "short_range/2026110312",  // to the query string; omit for plain strings
  decode: (s) => ({ … }),           // from it; throw or return undefined if malformed
  remember: false,                  // save app changes to localStorage (default true)
  merge: undefined,                 // "keys": per-key saving, as layers do today (see below)
  mirror: true,                     // false: kept out of the address bar; only in a Share link
});

cycle.value;                        // resolved at boot
cycle.set(next);                    // an app change: URL + saved (if remember)
cycle.note(next);                   // a change made by code: URL only
cycle.onChange(fn);
```

Where a component's value starts:

1. the URL, if it has the key (and it decodes);
2. otherwise the saved value in localStorage;
3. otherwise `default`.

Which writes happen:

| Change comes from | URL | localStorage |
|---|---|---|
| the app (a click, a typed value, `set()`) | written | written (if `remember`) |
| the URL at load | left as is | **not** written |
| code reacting to something else: `note()` | written | **not** written |

`note()` is today's `noteLayer()`, and `set()` is `saveLayer()`. So opening a
link changes nothing saved until the user changes something themselves, and
then only that component is saved.

`merge: "keys"` is for set-like components (`plugins`, `layers`, `open`):
the value is a set of keys, and an app change saves **only the key that
changed**, merged into what's saved. This is exactly how `saveLayer` treats
one toggle today. Suppose a link showed the rain track and the user then
shows the flow particles. Only "flow particles on" is saved; rain isn't
added to their usual set.

The address bar keeps mirroring the full current state, so a reload
restores the page as it was (`replaceState`, as now). It's also a link the
user can copy by hand. The exception is a component with `mirror: false`
(`styles`): it's personal, so it only goes into a link when ticked in the
Share popover. A `styles=` that arrived in a link stays in the address bar
for that visit, so a reload keeps it.

### Core components

| Key | Label | Value | Remember | Today |
|---|---|---|---|---|
| `plugins` | Plugins | enabled plugin ids | yes, per key | new |
| `layers` | Visible layers | visible entries and tracks (`terrain`, `flow.particles`, `rain.rain`, …) | yes, per key | `layerprefs.js`, core and some plugin keys |
| `open` | Open panels | expanded panel ids (UI only) | yes, per key | URL only |
| `map` | Map view | `zoom/lat/lng[/bearing[/pitch]]` | no | URL only |
| `bucket` + `path` | S3 location | the browsed folder | no | URL only (written once the browser has been used) |
| `time` | Time | the playhead (epoch ms) | no | new |
| `run` | Run display | variable, scale, colour map, range | yes | new |
| `units` | Flow units | m³/s or ft³/s | yes | `units.js` |
| `styles` | Map styles | non-default style target values (`mirror: false`) | yes (the style editor's saved values) | `mapstyles.js`, localStorage only |
| `panels` | Panel layout | panel order and hidden set | yes | `panelLayout` cookie |

Plugins add their own: `nwm` (as today), the forcing cycle path, the rain
product and window (the gap `todo.md` lists), NEXRAD stations, and the
flood level and reference point. Each plugin decides what is worth
sharing.

Decided defaults in the "Remember" column:

- **`map` is not remembered.** A visit without a link starts at the
  default view, not where the user left off. Only a link (or a reload,
  through the address bar) restores a camera.
- **`layers` is remembered**, knowing that a remembered `flow.particles`
  or `flood.map` restarts the particles or the flood map on every visit.
  That's intended: the user left them on.
- **`panels` is not shared** (the Share popover doesn't list it) and not
  in the URL. It's an ordinary saved setting in the store's localStorage
  (see *The panel menu*).

Rules between components:

- **`layers` and `open` imply `plugins`** for that page. A link that shows
  `rain.rain`, or opens the `rain` panel, loads the rain plugin for that
  visit, without saving it as enabled. A key whose plugin isn't enabled and
  isn't implied is dropped.
- **`plugins=` forms:** an explicit list (`plugins=rain,nexrad`) means
  exactly those. A diff (`plugins=+nexrad,-sim`) means the receiver's set
  with those changes. The Share popover writes the explicit form, so a link
  looks the same to everyone; the diff form is for hand-written links.
- A malformed value is ignored with a console warning, falling back to
  saved, then default. A bad link never blocks the page.

### The panel menu

The sidebar header's panel settings menu (`ui/panelsettings.js`) already
shows, hides and reorders panels, saved in the `panelLayout` cookie. It
becomes the place to enable plugins too, rather than a separate Plugins
popover:

```
Panels                                   drag to reorder
  [x] Run
  [x] S3 browser
  [x] Upload
  [x] NWM Forecast          plugin  [enabled]
  [ ] NEXRAD                plugin  [disabled]  (not loaded)
  …
```

- **Core panels** keep today's behaviour: show/hide and order, a
  preference not a lock. A hidden panel something opens (`open=`) still
  shows while open.
- **Plugin rows** add an **enabled** switch, separate from the
  shown-in-sidebar checkbox. A plugin can be enabled with its panel hidden:
  its layers and tracks still work, which is the point of moving
  visibility out of panels.
- **Enabling** loads the plugin immediately: manifest, panel, `setup`, and
  its entries and tracks at their saved or default visibility. Plugins it
  requires are enabled too.
- **Disabling** hides its panel, entries and tracks. It's gone after the
  next reload (no runtime unload), and the row says so. Plugins that
  require it are disabled too.
- **Saving.** Enabling and disabling are app changes to `plugins`, saved
  per plugin. Order and the shown set move out of the `panelLayout` cookie
  into the store's localStorage (the `panels` setting, same format: ids in
  order, hidden ones prefixed `-`), so every saved setting lives in one
  place and nothing needs renewing on each visit to beat browsers' cookie
  lifetime cap. On first load the old cookie, if present, is read once
  into the store and deleted.

### The Share popover

A **Share** button (share icon) in the sidebar header opens a popover:

```
Share this view
[x] Plugins            rain, flow, nexrad
[x] Visible layers     flowpaths, gages, hillshade, flow.particles, rain.rain
[x] Map view           8.2 / 35.12 / -97.4
[ ] Open panels        rain
[ ] S3 location        ciroh-…/outputs/v2.2/…
[x] Rainfall           MRMS · 2026-05-01 → 05-07
[ ] Time               2026-05-04 18:00Z
[ ] Map styles         3 changed (HUC8, NextGen flowpaths)
https://…/?plugins=rain,flow,nexrad&layers=…&map=…   [Copy]
```

- One row per registered component, with a short summary of its current
  value. Components still at their default are listed but unchecked.
- The link below updates as boxes change. **Copy** writes it to the
  clipboard and shows "Copied" briefly. **Open in new tab** is a handy
  way to check the link.
- The checkbox choices are remembered (in `ctx.storage` for the share
  popover itself), so someone who never shares the camera doesn't have to
  untick it every time.
- **Map styles** is the exception: it starts unticked every time the
  popover opens, and its choice isn't remembered, so styles only leave the
  browser when the user asks for it in that link.
- Plugin components go with their plugin. If Plugins is unchecked, a
  plugin's own components are still allowed, because the receiver's set or
  `layers`/`open` (which imply the plugin) decides whether they apply.
- A component that would start a big download when the link is opened
  (a rain window, a CONUS NWM run) should load through the plugin's usual
  confirm, not silently.

## Extension points

These are where the core currently imports plugins. Each becomes a
registry the core owns and plugins add to. The layers menu and the timeline
(above) are two of them.

### Clicks (`ctx.clicks`)

Before the migration the priority was spread across handlers in
`map/interactions.js`:
- `onCatchmentClick` checked `state.brushActive`, gages and reaches, and
  only then called into forcing;
- `onUsgsSiteClick` defers to `runGageAt`;
- flood swallows clicks in the capture phase while picking.

The host owns the single map click handler:

```js
ctx.clicks.add({
  layers: ["forcing-divides"],
  priority: 10,                       // higher wins
  enabled: () => service.hasSource(),
  onClick(feature, e) {},
});

const release = ctx.clicks.capture((e) => { … });  // modal: gets every click until released
```

On a click, an active capture gets it exclusively (the most recent capture
if there are several). Otherwise the host queries the union of enabled
handlers' layers once, and the highest-priority handler with a hit gets it.
A handler whose layer entry or track is hidden doesn't take part.

| Priority | Handler | Owner |
|---|---|---|
| 100 | reach → info panel and hydrograph (either network; NWM reaches with no run loaded too) | core |
| 90 | the run's gage | core |
| 80 | USGS catalog site | usgs |
| 10 | catchment → hydrograph on that catchment (forcing plots) | forcing |

Captures: flood's reference pick, the sim water brush, the erosion
terrain brushes, the export area box and the annotation tools. `state.brushActive` is gone (step 13).

The brushes and the export box are drags, not clicks. So a capture can ask
for pointer gestures (`ctx.clicks.capture({ down, move, up })`). The host
then turns off `dragPan` while it's held, as export does by hand now, and
turns it back on when the capture is released.

### Hover tooltip (`ctx.hover`)

`ui/overlaytooltip.js` already gives forcing, rain and HUC one tooltip,
with a section each. It imports all three, so it becomes a host with
sections:

```js
ctx.hover.section({
  order: 20,
  enabled: () => track.visible(),     // today: "panel open and layer showing"
  rows: (point, lngLat) => [["Rain", "3.2 mm/h"], …] | null,
  outline: (point) => ({ kind: "divide", id } | { kind: "cell", geometry } | null),
});
```

The host owns the placement (below-left of the cursor: reach and gage
tooltips take below-right, flood above-right) and the shared outline
(`HOVER_DIVIDE_LAYER` via feature-state, `HOVER_CELL_SOURCE`). The "panel
open" condition goes, along with open-means-active. A section shows while
its data is visible.

The reach and gage tooltips and flood's elevation tooltip stay as they
are. They could join later.

### Right-click menu (`ctx.contextMenu`)

```js
ctx.contextMenu.add({ order: 10, items: ({ point, lngLat, catchment, reach }) => [ … ] });
```

The host computes `catchment` (the core divides query) and `reach` (on the
active network) once, collects items by `order`, and renders. Current
items: forcings (forcing), hydrograph and upstream highlight (core), "Winds
aloft here" (winds).

### Search (`ctx.search`)

```js
ctx.search.add({ order, prefix: /^huc\d*\b/i, suggest: async (text) => [{ text, sub, run() }] });
```

- **Search stays a core control.**
- **Providers.** USGS river groups and sites become a `usgs` provider. HUC
  units become a `huc` provider; its `prefix` (`huc 1027`, `huc8 kansas`)
  limits a query to that provider.
- **Catchments.** Lookup by `cat-N`/`wb-N` stays core. The "open its
  forcing plot" follow-up becomes a host event, `catchment-focus`; forcing
  subscribes to it and, with a source set, opens the hydrograph on the
  catchment.
- **Shared matching.** Name matching is the shared library, so providers
  rank alike.

### The dock: one hydrograph

The hydrograph and the forcing plot shared the bottom dock and closed each
other through a `dockopen` document event. Since step 10 there is **one
dock**: the hydrograph, a stack of plots for one
place (see *Hydrograph*). A reach shows its flow on main and, with
forcings loaded, its catchment's forcings on plots above it; a clicked
catchment opens the same dock on that catchment, with whatever applies
(forcings, rain at the point, and its flowpath's run series if a run is
loaded). `ui/forcingplot.js` and the `dockopen` event go, and there is no
`ctx.dock`: plugins put plots in the dock through `ctx.hydrograph`, and
open it with `ctx.hydrograph.open(target)`.

### Map controls (`ctx.mapControl`)

`ctx.mapControl(el | IControl, position)`: sim's on-map play/reset/brush
buttons (markup in `index.html` today) and any future per-plugin buttons.
The bottom-left corner is reserved for the layers menu.

### File drops (`ctx.files`)

Three panels take dropped files: run upload (NetCDF/Parquet), forcings
(forcing NetCDF) and GeoPackage. GeoPackage also listens on the whole
window, in the capture phase, so a `.gpkg` dropped on the run upload zone
reaches it. It also stops any unhandled drop from navigating the page away.
That window-wide handler belongs to the host:

```js
ctx.files.accept({
  match: (file) => /\.gpkg$/i.test(file.name),
  priority: 10,
  onDrop(files) {},                 // also opens the plugin's panel, as today
});
```

- **Drop anywhere.** Each file goes to the highest-priority acceptor that
  matches. A drop zone in a panel still takes what's dropped on it. The
  window-level route only applies outside zones, or to files the zone's
  owner doesn't match.
- **Unclaimed files** are ignored with a status message rather than
  navigating away.

### Legends (`ctx.legends`)

The Export panel draws a legend by reading the run's legend out of the DOM
(`legendTitle`/`legendMin`/`legendMax`) and `runColors()`. Every variable
control already knows its legend, so it registers one. Legend-only owners
register theirs directly:

```js
ctx.legends.add({ id, title, min, max, colors, labels?, visible: () => bool, style? });
```

Export (or anything else that wants the map's key) lists the visible ones.
Export can then offer every visible layer's legend, not just the run's.

The same registry feeds the **Legend panel** that replaces Map Styles once
every style target has a gear (see *Style targets*):

- It lists the visible legends in layers-menu order: colour ramps for data
  layers, and a swatch (colour, width) for a plain layer whose entry has a
  style target but registered no legend, such as a HUC level.
- An entry with a style target (`style`, or its layer entry's) has a pencil
  that opens the style window on that target.
- Colour map, scale and range aren't edited here; they stay in the data
  panels.

### Rendering for export

`map/export.js` resizes the live map to the output size, waits for idle
and reads the canvas back. A running animation keeps the map from idling
(it waits up to `IDLE_TIMEOUT_MS`), and deck.gl overlays aren't in the
image. Two hooks would help, without being required for the first cut:

- `ctx.render.onExport({ pause, resume })`: animated owners (flow
  particles, sim, timeline playback) pause for the capture.
- Deck overlays could be composited from their own canvases. That's
  export's business, but it needs `map/deck.js` to expose them.

### Run sources (`ctx.runs`)

NWM loads a run onto the map the way the S3 browser and upload do. Plugins
that produce runs use the core pipeline rather than the loader's
internals:

```js
await ctx.runs.load(dataset, { label, key, fitView });   // promote() + registerSource()
```

The run then behaves like any other: the Run panel, the timeline track, the
hydrograph, gages for its network, the flood map, diffs.

### Exclusive resources (`ctx.claim`)

Sim and a loaded run both want the flowpaths paint and feature-state. That
used to be resolved by `stopSimForDataset` having to be registered before
`syncPaintToDataset`. Instead (`map/claims.js`):

```js
const release = ctx.claim("flowpaths", { onRevoke() { stopSim(); } });
```

- **Run loading** claims the run's network in `promote()`. That's the
  hydrofabric flowpaths for the sim conflict; NWM runs claim `nwm-flowlines`,
  which nothing else wants yet.
- **Claiming** revokes the current holder first (calls its `onRevoke`
  synchronously). `clearData()` releases the claim.
- **Subscriber order** of `onActiveDatasetChange` stops mattering for this.
- **Hiding** the run's track or the sim's entry doesn't release the claim.
  It only restores the plain paint while hidden.

### Hydrograph (`ctx.hydrograph`)

What the hydrograph has today:
- the **main plot** (flow / velocity / depth, with metrics and A/B
  compare);
- the **A − B diff strip** under it;
- **strips above it**, each with its own y axis and units, kept out of
  `view.series` and the scores. The `strips` table already generalises
  them, with one share of the height each (`STRIP_SHARE`):
  - **rain** at a point;
  - the **forcing** variable picked for the reach's catchment, read from
    the loaded forcing run (fetching the row if it isn't in), as bars or a
    line per `forcingMeta(v).bars`;
- side-panel sections for the **NWM retrospective** (only for NWM reaches),
  **rain** and **forcings** (only for hydrofabric reaches, with a forcing
  source set). The retrospective and rain sections have a date range, a
  measured download estimate and a Load button, because nothing touches
  the network until asked. The forcing section has a variable picker and a
  Show button, and stays on as the reach changes (`forcingOn`).
- a **measure tool**: click two points on the main plot for Δ value and
  Δ time. Points snap to the nearest visible sample.

The strips and the retrospective are imported straight from `rain`,
`forcing` and `nwm`. They become the first plugin providers. The `strips`
table is most of the way to the plot stack below.

The hydrograph becomes a stack of **plots** sharing one time axis. Each plot
has one y axis and one set of units. `"main"` is today's chart, the diff
strip stays attached to main, and other plots sit above or below it.

```js
ctx.hydrograph.definePlot({
  id: "rain",                    // the name providers put series on
  label: "Rain",
  units: "mm/h",                 // required for a new plot
  kind: "area",                  // default for its series: "line" | "area" | "bar" | "step"
  position: "above",             // relative to main
  height: 0.24,                  // share of the chart's height (today's RAIN_STRIP_SHARE)
});

ctx.hydrograph.addProvider({
  id: "rain",
  applies: (target) => true,     // retro: target.reaches === "nwm"; forcing: "hydrofabric"

  // Optional side-panel section: the load controls (product, window,
  // estimate, Load button, credit). Rebuilt on each new target.
  section: { title: "Rainfall", build(el, target, api) {} },

  // Series for the target. Called when the hydrograph opens on a target
  // that applies, when main's variable changes, and after api.update().
  // A bandwidth-heavy provider returns [] until its section's Load
  // button has run.
  series(target, { variable, window }) {
    return [{
      plot: "rain",              // "main", an existing plot, or one defined above
      key: "rain:mrms",
      label: "MRMS",
      times, values,             // epoch ms; Float32Array or number[], NaN for gaps
      units: undefined,          // omit: the plot's units are assumed
      kind: undefined,           // omit: the plot's kind
      color, dashed,
      reference: false,          // true: an observation, scored against like USGS today
    }];
  },
});
```

- **`target`** is `{ reachId, reaches, catId, site, lonLat }`. `reaches`
  is the network: retro only applies to `"nwm"`, and grid ids collide with
  reach ids, so providers check it. `catId` is the hydrofabric catchment
  (`wb-N` → `cat-N`), for catchment-keyed providers like forcing. A
  catchment click makes a target the other way round (`cat-N` → `wb-N`,
  `reaches: "hydrofabric"`), so it's the same target as clicking its
  flowpath.
- **Opening.** `ctx.hydrograph.open(target)` opens the dock on a target.
  The core's reach and gage clicks, forcing's catchment click, the
  right-click menu and search's `catchment-focus` all go through it.
- **`api`** in `section.build` has:
  - `update({ fit })`: series changed;
  - `status(text)`;
  - `window()`: the span the runs' series cover, for prefilling date ranges;
  - `variable()`, `point()` (the target's `lonLat`, else the middle of the
    reach's geometry, else its gage) and `current(target)` (is it still
    the open target, after an await).
- **`series` ctx** is `{ variable, window(), status(text), current() }`.
  `series` may return a promise: what's synchronous is drawn at once and
  a promise's series are added when it lands, if the target is still open.
  `window()` covers the series of providers ordered before it.
- **Plots by name.** `"main"` always exists. A plot defined by any plugin
  can be used by any provider, so forcing's precipitation and rain's
  products can share `"rain"` if their units match. Defining a plot id
  that already exists returns the existing plot. A different `units` is an
  error.
- **Units.** A series that omits `units` is drawn on its plot's axis as is.
  A series whose `units` differ from its plot's gets a **right-hand axis**
  on that plot. That's one extra per plot; a third unit is rejected with a
  console warning. Every new plot must declare `units`.
- **Main plot and flow units.** Main's units are the run variable's
  (`variableInfo()`), shown through `units.js` like the rest. Providers
  receive `variable` and return main-plot series for it, or none.
- **Metrics.** Series on main take part in the A/B compare and the skill
  tables. Series with `reference: true` are scored against, as USGS
  observations are now. Secondary plots get no metrics (for now). That
  keeps today's rule for rain.
- **Shared behaviour.** Zoom, pan, the crosshair and the tooltip work across
  every plot. The legend toggles any series. Empty plots are hidden, main
  included, so a catchment with no run loaded shows just its forcings.
- **Forcings.** The forcing provider takes over the forcing plot's job.
  Its section's variable picker chooses which forcing variables to show
  (several at once, not one strip). Precipitation goes on `"rain"`, next to
  the rain products when units match; each other variable (temperature,
  radiation, …) gets its own plot above main, in display units
  (`forcingMeta`). It's sticky, and it reads the loaded forcing run,
  fetching the catchment's row if it isn't in.
- **Core providers.** The loaded runs (`data/sources.js`) and USGS
  observations (`fetchGageFlow`) become the first two providers, so core
  and plugins use one path.
- **Sticky providers.** A provider can stay on across targets, as the
  forcing strip does once shown. Its section keeps that state, and
  `series()` is called for each new target.
- **Measure tool.** It stays core and measures on `"main"`. Measuring on
  other plots, or across them with Δ in each plot's own units, can come
  later.
- **Load windows.** A provider's window can later take the same `window`
  shape as tracks (see *Reserved for later*), so dragging the chart's edge
  can extend it too.

The plot stack is a reusable component (`ui/timeplot.js`). The forcing
plot's own D3 code goes; its plots are part of the one hydrograph dock
(see *The dock: one hydrograph*).

### Variable control (component, not a plugin)

The Display Variable panel's pieces are repeated with small differences
across panels. Today the run's panel has variable buttons (disabling ones
the run lacks), scale, colour map, colour range (full / view) and flow
units, plus the legend:

| Panel | Variable | Scale | Colour map | Range | Legend |
|---|---|---|---|---|---|
| run | yes | yes | yes | full / view | yes |
| forcing | yes | yes | yes | — | yes |
| rain | (product) | — | — | — | yes |
| flow | ("colour by") | — | yes | — | yes |
| NEXRAD | (product) | — | — | — | yes |
| sim | — | — | — | — | yes |
| flood | — | — | — | — | yes |
| winds | — | — | — | — | yes |

So the variable panel stops being a panel and becomes something others
embed. It's a **component** (`ui/variablecontrol.js`, via
`ctx.ui.variableControl`), **not a plugin**:

- A plugin is a singleton you can turn off. This is instantiated many times,
  once per owner, each bound to different data. Nobody should be able to
  disable the run's legend.
- If it were a plugin, nearly every other plugin would have to `require` it,
  so it could never actually be left out.
- It has no map state of its own. It renders controls and tells its owner
  what changed; the owner does the painting, as now (*expression =
  per-variable, feature-state = per-timestep* stays the owner's job).

```js
const vc = ctx.ui.variableControl({
  mount: ctx.$("forcingVarSlot"),
  dataset: () => service.run(),        // anything dataset-shaped (matrices, bounds, derived()); or null
  variables: [{ key, label, units, scale?, offset? }],   // omit for legend-only;
                                       // a run's come from datasetVariables()/variableInfo()
  show: { variable: true, scale: true, colormap: true, range: false, legend: true, stats: true },
  value: { variable, scale, colormap, range },  // initial
  legend: { min, max, labels: ["Slow", "Fast"], gradient },  // for owners without a dataset
  setting: "forcingDisplay",           // optional: make it a shareable component (URL + saved)
  onChange({ variable, scale, colormap, range }) {},
});

vc.value;          // { variable, scale, colormap, range }
vc.refresh();      // bounds or stats changed (a load batch landed, the view refit)
vc.setTime(index); // updates the "now" statistics
```

- **Dataset-backed** owners (the run, forcing) get everything from
  `derived(dataset, variable)` and `color/*`, which already work on any
  dataset-shaped store:
  - bounds for the legend;
  - class breaks for quantile and Jenks;
  - diverging-first colour maps and signed scales when `dataset.isDiff`;
  - disabled buttons for variables a run lacks (`hasVariable`).
- **Range** `"view"` uses `map/viewrange.js`'s stand-in dataset, as the run
  does now.
- **Statistics** (`show.stats`) come from the same cache (or the view
  stand-in when the range is `"view"`):
  - over the whole run: min / median / p95 / max from the distribution
    samples;
  - at the current step: the mean and total from the per-timestep totals,
    plus the count with data.

  Both update on `setTime`.
- **Units.**
  - Flow values go through `units.js` (`toDisplay`, `displayUnits`).
  - Other variables can carry `scale`/`offset` for display, as
    `forcingMeta` does: the map paints in file units, and the legend and
    stats show display units.
  - The flow-units picker itself is a core setting (`units`), shown in the
    Run panel and respected everywhere.
- **Legend-only** owners (sim, flood, winds, NEXRAD, flow, rain) pass
  `legend` and get the same markup and styling, without the controls they
  don't use.
- **Not style targets.** Colour map, scale and range stay in the control,
  in the owner's panel (see *Style targets*). The `show` flags only drop
  the ones an owner has no use for.

The core **Run** panel embeds one for the active run (merging today's
Dataset Info and Display Variable panels), with `setting: "run"`.

## Services

A plugin exposes an API by returning `service` from `setup`. Others get it
with `ctx.use(id)`. It's synchronous, since setup order guarantees the
provider is ready. It returns `null` for an `optional` plugin that isn't
enabled, and it's an error to `use` a plugin not listed in
`requires`/`optional`. The core uses services with `host.peek(id)`
(`null` if not enabled) and must always have a fallback.

Once the shared libraries are extracted and the extension points exist,
few services remain:

**`forcing`**
- `hasSource()`, `ensureCatchment(id, point)` (`openPlot` goes: the
  hydrograph opens on the catchment instead)
- `run()` (the current ForcingRun or null), `onChange(fn)`
- `loadLatestShortRange()`, `loadViewport(opts)`
- `MIN_ZOOM`
- Used by: sim (rain mode).

**`flow`**
- `particles` (the entry handle; erosion calls `particles.set(true)`)
- `state`, `erosionState` (settings objects, for shared sliders)
- `rebuildField()`, `commitErosion()`, `fieldZoom(dem)` (as built: the
  brushes moved to erosion, so `setBrushTool` is erosion's own)
- Used by: erosion. Terrain edits are in the core DEM service now.

**`usgs`**
- `meta(siteId)` (sync, null if absent), `onChange(fn)`
- Used by: core gage tooltips and the gage panel (fall back to `fetchGageMeta`).

**`winds`**
- `showAt(lat, lon, time?)`, `fetch(lat, lon, …days)`, `windAt(...)`
- Used by: its own context menu item. Nothing else once birds are gone.

**`sim`**
- `onUpdate(fn)`, `reachState(id)`, `deposit(...)`
- Internal (brush, rain) unless something else needs it.

### Events

Core events plugins can subscribe to:

- `ctx.onDataset(fn)`: the active run changed (wraps `onActiveDatasetChange`)
- `ctx.onTimeChange(fn)`: the run's timestep changed (`onTimeChange` in `ui/time.js`; the flood map uses it)
- `ctx.on("catchment-focus", fn)`: a catchment was picked by search
- `ctx.onMap("settled", fn)`: the camera stopped moving (the `idle` gate above)
- `ctx.time.onChange(fn)`: the playhead or the set of tracks changed
- `onFlowUnitsChange` stays a core import (`units.js`)

Plugins announce their own changes through their service (`onChange`), as
`forcing/store.js` already does.

## Settings and state

- **Settings objects move.** Each plugin's settings object moves from
  `src/state.js` into the plugin's `state.js`:
  - `rainState` into `rain`;
  - `flowState` and `erosionState` both into `flow`;
  - `nexradState` into `nexrad`;
  - `forcingState` into `forcing`.

  `src/state.js` keeps `s3State`, `state` (the run) and `map`.
- **Flags that go.** The `active`/`visible` flags that mirror panel or icon
  state (`flowState.active`, `erosionState.active`,
  `forcingState.visible`, `rainState.visible`) go. An entry's or track's
  visibility replaces them.
- **Links.** Whatever should survive a link or a reload goes through
  `ctx.setting`. Plain settings objects are still fine for everything
  else. Not every slider needs to be in a link.
- **Appearance settings.** Within a plugin's settings object, keep
  appearance settings (opacity, width, colours) grouped together, so they
  can become style targets later.
- **Sim flags.** `state.simActive` and `state.brushActive` go: the
  flowpaths claim and click capture replace them. Code that asks "is the
  sim running" asks `claimant("flowpaths") === "sim"` (`map/claims.js`).
- **Constants.** `src/config.js` has grown to hold every mode's constants.
  Plugin ones move into the plugin's `config.js`: RAIN_*, NWM_* (except
  what the core network needs), NEXRAD_*, FLOOD_*/FIM_*/HAND_*, FLOW_*,
  USGS_*, HUC_*, and the sim and forcing sections. Ones the core still
  reads (e.g. `DIVIDE_FEATURE`, `REACH_SETS`, `TIMELINE_COLORS`) stay.

## Migration

Each step leaves the app working. Commit per step.

0. **Remove bird mode.** *(done)*
   - In `nexrad`: the `BIRD` pseudo-moment and its product entry, the `PF`
     per-height sums in `data/workers/nexrad.js`, `nexrad/birds.js`,
     `nexrad/surface.js`, the profile tables, `birdRange` and its slider,
     and the winds/forcing imports in `nexradpanel.js`.
   - Move `compass()` into `src/winds/`.
   - Remove the bird mode text in CLAUDE.md.
   - After this, nexrad and winds import no other mode.
1. **Extract shared libraries.** No behaviour change: *(done)*
   - HDF5 range reads (forcing + NWM): `data/workers/hdf5.js` (generic;
     `readForcingLayout` moved into `workers/forcing.js`) and
     `data/workers/ranges.js` (`RANGE_REQUEST_COST_BYTES`);
   - name matching (USGS + HUC): `data/namematch.js`;
   - the network facts (crosswalk, NWM feature table, NWM file names):
     `data/networks.js`. Its worker tasks (`nwmIds`, `crosswalk`) are core
     tasks, not the NWM plugin's;
   - the divides query: `map/divides.js`. It queries `FORCING_LAYER`, the
     always-rendered fill on `divides`; that fill stays core (renamed) when
     forcing moves out.
2. **DEM service.** *(done)* Split tile fetching, mosaics, terrain edits and
   routing out of `flow/` into `src/dem/`, with flow's field and flood's
   HAND as task modules. This is the biggest pure refactor; flow and flood
   should behave identically after it.
   - `src/dem/`: `dem.worker.js` (the old flow and terrain workers in one
     script), `mosaic.js`, `tileio.js`, `route.js`, `deltas.js`,
     `terrain.js`, `source.js` (`demSource`, `visibleBox`, `boxAt`) and
     `worker.js` (`newDemWorker`). Config: `DEM_SOURCE`, `DEM_MAX_ZOOM`,
     `DEM_EDIT_SOURCES`.
   - Task modules: `flow/fieldtask.js` (`field`, with `flow/cells.js`) and
     `fim/handtask.js` (`hand`, with `fim/hand.js`; now the flood plugin's
     `worker/handtask.js`), sent as
     `{ type: "task", module, task, … }`. `ctx.dem.run` (step 5) wraps that.
   - One worker *script*, one *instance* per user (field, flood, map tiles),
     as before: sharing an instance would queue flood's HAND behind the
     field's routing and both behind the map's edited tiles.
3. **Settings store.** *(done)*
   - `ui/settings.js` with the URL → saved → default rule, `set`/`note`,
     and per-key merge.
   - Port `layerprefs.js`, `open=`, `map=`, `bucket`/`path`, `nwm=`,
     flow units, the style editor's saved values (`styles`) and the
     `panelLayout` cookie (`panels`, migrated once from the cookie) onto it.
   - Then add the Share popover.
   - As built: everything saved is one localStorage entry (`settings`);
     the old `layerToggles`, `flowUnits` and `mapStyles` entries and the
     cookie are migrated once by each component's `legacy()`. A component
     reaches the address bar once it has changed or came in the URL
     (`layers` gets there at load, as its controls note their state).
     `open` is **not remembered yet**: until step 4, opening a panel starts
     its layer, so a remembered one would start flow particles or the NWM
     cycle lookup on every visit. Make it `remember: true` in step 4.
     Components take a `live()` getter for the popover (the camera, which
     is only noted on `moveend`), and `url: false` (`panels`).
     `plugins`, `time` and `run` come with the host, the timeline and the
     variable control.
4. **Layers menu, visibility out of panels.**
   - ✅ Build the menu on the store and move the core toggles into it
     (`map/layers.js`, `ui/layersmenu.js`; terrain, hillshade, flowpaths,
     NWM flowlines, catchments, gages and labels are entries, and the map's
     toggle buttons are gone).
   - ✅ Replace every `registerPanelLayer` with an entry or a track's
     `visible`/`setVisible`, and point the timeline's eyes at tracks. (The
     run's eye hides its colouring; erosion got an "Erode the terrain"
     checkbox, since its panel no longer starts it. Track visibility isn't
     saved yet: that comes with the host's `ctx.time`.)
   - ✅ Delete `ui/panellayers.js` (and `map/layerprefs.js`), the map's
     toggle buttons, and every panel's open-means-active `onToggle`. `open`
     is remembered.
   - ✅ The hover tooltip's "panel open" condition goes in this step too.
   - ✅ GeoPackage packages and tables become dynamic entries
     (`persist: false`, a sub-group per package).
   - ✅ The Map Styles targets get their gear on the matching rows, opening the
     centred style window (`ui/stylewindow.js`; GeoPackage tables pass an
     inline target).
   - This is visible to users. It's worth landing on its own, before any
     plugin moves.
5. **Host skeleton.** *(done)*
   - `plugins/host.js` with boot, panel shells, `ctx` basics, entries,
     `whileShown`, slots in the style, `ctx.layers`, plugin worker tasks.
   - The `plugins` component, and plugin rows in the panel menu.
   - The style target registry (`ctx.style`) over today's `STYLE_TARGETS`,
     the window drop host (`ctx.files`) and legends (`ctx.legends`).
   - Wire it from `map/init.js`, with no plugins yet.
   - As built:
     - `plugins/index.js` lists `{ id, load, enabled, after? }`, so ids and
       defaults are known before any manifest loads. Every manifest is
       imported at boot (they're small), so the panel menu can list plugins
       that are off.
     - `layers=` / `open=` imply a plugin only when they came in the URL.
       `plugins=` takes the explicit and `+`/`-` forms (settings' `decode`
       now gets the saved-or-default value as a second argument).
     - Turning a plugin off removes its panel from the sidebar (the menu
       lists it as a plugin row), and turning it back on in the same
       session waits for a reload.
     - New core modules: `map/settled.js` (the `settled` event),
       `ui/files.js` (the drop host; gpkg's window handler moved onto it)
       and `ui/legends.js` (the run registers its legend, and Export draws
       every visible legend). `registerStyleTarget` in `map/mapstyles.js`
       keeps the saved values of targets that aren't registered.
     - `ctx` also has `emit`, `onTimeChange`, `mapControl`, `deck` and
       `storage`. Not yet: `ctx.dem` (flood and flow keep their own DEM
       workers until step 9), `ctx.ui.variableControl` (step 7), and the
       extension points (`clicks`, `hover`, `contextMenu`, `search`,
       `hydrograph`, `runs`, `claim`), which land with the step that first
       needs each.
     - A plugin layer is re-added from its spec after a style change, so
       paint set at runtime has to be set again (on `style.load`, or
       through a style target's `apply`).
     - Track visibility is saved for plugin tracks (`<id>.<key>` in
       `layers=`); the core's tracks still aren't.
6. **Pilot: `winds`.** Self-contained after step 0. *(done)* Proves out the panel
   shell, an entry (its marker), `ctx.contextMenu` and a service.
   **`export`** and **`gpkg`** follow. Both are self-contained apart from
   the extension points above: export needs legends and a capture for its
   box; gpkg needs dynamic entries, file drops and session style targets.
   - Winds, as built: `src/plugins/winds/` (manifest, `panel.html`,
     `panel.css`, `plugin.js`, `openmeteo.js`, `compass.js`); its panel goes
     after HUC's (`after` in `plugins/index.js`). `ctx.contextMenu` is
     `addContextMenuItems` in `ui/contextmenu.js`, whose own items moved
     onto it. Manifest paths became folder-relative strings so `build.sh`
     can copy them. The flood panel's borrowed `.winds-meta` became the
     core `.meta-line`. Removing an entry now marks it hidden before its
     `hide()` runs.
   - Export, as built: `src/plugins/export/` (`plugin.js`, `export.js`,
     `exportgrid.js`). `ctx.clicks.capture` exists in its modal form only
     (`map/capture.js`, `capturePointer`): the map's left button goes to
     the newest capture, stopped in the capture phase on the map container,
     so nothing pans or clicks under it; `ctx.clicks.add` comes with the
     click priorities. The render overlay is made by the plugin, its saved
     options moved to `ctx.storage` (migrated once from `exportOptions`),
     and `ctx.on(target, type, fn)` adds a DOM listener for the plugin's
     life.
   - GeoPackages, as built: `src/plugins/gpkg/` (`plugin.js`, `gpkg.js`,
     `worker/gpkg.js`, the first `workerTasks`). Its Map Styles section
     went: each table registers a `session` style target, listed by the
     panel under the package's name and opened by the row's gear, with a
     Reset to the colours it was given. A package is a sub-group
     (`ctx.layers.entry({ group: { id, … } })`, removed with
     `ctx.layers.removeGroup`). The host now turns a plugin off past a
     throwing `hide()` rather than stopping halfway.
7. **Variable control.** Extract it from the Display Variable panel and
   build the Run panel on it. Then use it in the legend-only panels as each
   one migrates. *(control and Run panel done)*
   - As built: `ui/variablecontrol.js` as specified, plus `show.units` (the
     flow-units picker, a core setting, shown in the Run panel),
     `colorDataset` (the view stand-in, for the legend and the
     distribution stats) and `idPrefix`. `refresh()` returns the value
     rather than calling `onChange`, so the owner paints the new run once.
     The `run` component is `variable,scale,colormap,range` and holds the
     user's choice; a diff's colour map is kept apart and not saved.
     Stats: min / median / p95 / max over the colour range's data, and
     this step's mean, total and count over every feature
     (`stepTotals()` in `data/access.js`, shared with the run's clip).
     `ui/runpanel.js` is the Run panel; `panels.js` keeps collapsing and
     status lines. Forcing keeps its own controls until it migrates.
8. **`nexrad`, `huc`, `usgs`.** *(done)*
   - Nexrad: `ctx.deck`, `ctx.worker`, the stations entry, its `pick`
     tracks.
     - As built: `src/plugins/nexrad/`, its decoder a worker task
       (`decode`; the pool now transfers typed arrays nested in a task's
       result). New on the host: `ctx.deck.load()`, `ctx.clicks.own(layer)`
       (the core's click handlers skip it, replacing `NEXRAD_SITE_LAYER`
       in `interactions.js`), and a track's `saveAs`, the key its eye is
       saved under, so the per-radar tracks save one `nexrad.radars`.
       `nexradState` left `state.js`. `.nexrad-row` stays core CSS (the
       flood panel uses it). The manifest's `layerGroup` keeps its group
       "NEXRAD" at order 45, where the core one was.
   - HUC: grouped entries, a hover section, a search provider, its style
     targets out of `mapstyles.js`.
     - As built: `src/plugins/huc/`, the index reads as worker tasks
       (`names`, `bounds`). New on the host: the manifest's `layerGroup`
       (`{ label, order, eye, defaults }`), `ctx.hover.section` (a
       `rows(point)` giving `{ title, rows }`; the outline isn't needed
       yet), `ctx.search.add` (`{ order, prefix, open, suggest, clear }`,
       `prefix` a function; a row's `run(search)` gets `setText`,
       `setStatus`, `begin` and `frame(bounds)`), an entry's `legacyKey`
       and a style target's `legacy`, which move `layers=huc8` and saved
       `huc8` styles to `huc.huc8`. The core's search rows are ordered
       around providers: catchment 0, the top river group and exact site
       10, providers 20+, other groups and sites 30, lookups 40.
   - USGS: entries, a search provider, a core consumer via `host.peek`.
     - As built: `src/plugins/usgs/`, the catalog fetch a worker task
       (`catalog`), the dams and network-gage tables beside it. Its
       entries are `usgs.sites`, `usgs.labels` and `usgs.density` (a bare
       `density` is renamed); the core's gage entries now cover the run's
       gages alone ("Run gages", "Gage labels"). Its service is `meta`,
       `site`, `siteGroups`, `showSite` and `onChange`. The core reads it
       through `peekPlugin("usgs")` with a fallback each time: the gage
       tooltip, the run gages' filter and colour, and search's gage
       placement and direct lookup. New on the host: `onPluginsChange(fn)`
       for a core consumer to resubscribe. The search API gained
       `points(lonLats)` and `gage(id)`, and rows `className` /
       `dotClass`. The panel's `open=gages` maps to `usgs` (`ui/url.js`).
       The shared `.usgs-type` / `.usgs-range` rows stay core CSS.
9. **`flood`, `flow` + `erosion`.** On the DEM service.
   - Flood: two entries, the reference pick via `ctx.clicks.capture`, and
     `ctx.onTimeChange` for the flood map.
     - As built: `src/plugins/flood/` (`plugin.js`, `fim.js`, `hand.js`,
       `stage.js`, `gpupaint.js`, `constants.js`), its HAND task at
       `worker/handtask.js`, named for the DEM worker by `ctx.url(...)`
       (new on the host, with `ctx.onOff(fn)` for cleanup that isn't a
       listener: the FIM canvas source, the hover readout, the marker).
       Entries `flood.level` / `flood.run`, keys unchanged. The water
       layer is a spec at the `dem` slot whose ramp is mutated with the
       map. The hover readout is created by the plugin next to
       `#tooltip`; `FLOOD_LAYER` and `FIM_*` left `config.js` /
       `basemap-style.js`.
   - Flow/erosion: `requires`, the shared sliders, and the brushes via
     capture.
     - As built: `src/plugins/flow/` (`plugin.js`, `field.js`, `cells.js`,
       `particles.js`, `gpusim.js`, `debug.js`, `state.js` with both
       settings objects, `constants.js` with the `FLOW_*` constants from
       `config.js`), its field task at `worker/fieldtask.js` (by
       `ctx.url`, so `build.sh` lost its line); `src/plugins/erosion/`
       (`plugin.js`, `brush.js`, `panel.css` with the `erosion-brush-on`
       rules). Erosion `requires: ["flow"]` and binds the shared speed and
       momentum sliders to flow's `state` with `ctx.slider`. The brushes
       hold the map's left button through `ctx.clicks.capture` while a
       tool is on and erosion is ticked, so a stroke neither pans nor
       clicks through. Capture gained `touch: true`: a one-finger drag is
       down / move / up, and a second finger ends the stroke and is left
       to MapLibre's pinch. The footprint is a plugin source + layers
       (`erosion-brush`, `top` slot). Its `ctx.onOff` commits the erosion
       and releases the tool.
       `setupTerrainEdits()` moved to the core's `init()`.
10. **Hydrograph plots.** The plot stack, providers and sections. Port
    runs and USGS observations to providers first, with no visible change.
    Then the rain and forcing strips and the NWM retrospective section,
    through the `strips` table they already share. Then fold the forcing
    plot into the hydrograph (one dock, `ctx.hydrograph.open`, multiple
    forcing plots) and delete `ui/forcingplot.js` and `dockopen`.
    - As built: `ui/hydrograph.js` holds the plot stack and the provider
      registry (`defineHydrographPlot`, `addHydrographProvider`,
      `refreshHydrograph({ fit, sections })`, `onHydrographTarget`,
      `openHydrograph(target)`, `openCatchmentHydrograph(catId, lonLat)`).
      The core's providers are `ui/hydrocore.js` (`runs`, order 0;
      `usgs`, order 100, the `reference`); the others are still core
      modules until their plugin steps: `ui/retrohydro.js` (10),
      `forcing/hydro.js` (20), `rain/hydro.js` (30, defines `"rain"`).
      Section builders are `ui/hydrosection.js` (imports nothing).
      Above-main plots stack outward in definition order. A target gained
      `from: "catchment"`, set by a catchment click, the right-click item
      and search: forcing then shows its defaults (precipitation and
      temperature) if nothing is picked; the picked set is sticky. A plot
      click seeks the timeline when the axis is absolute. Main is hidden
      when only other plots have data. `ctx.hydrograph` is `definePlot`,
      `addProvider` (id prefixed, gated on the plugin being on, removed
      when it's turned off), `open`, `target`, `refresh` and `onTarget`.
      The plot stack isn't split out into `ui/timeplot.js` yet; nothing
      else needs it.
11. **`rain`, `nwm`.**
    - Rain: a track, a hover section, a hydrograph provider, a credit, and
      `ctx.setting` for product and window (closing the `todo.md` gap).
    - NWM: `ctx.runs.load`, a hydrograph provider, and the `nwm`
      component.
    - As built: `src/plugins/rain/` (`plugin.js`, `map.js`, `data.js`,
      `hydro.js`, `credit.js`, `constants.js` with the `RAIN_*` from
      `config.js`, `state.js` with `rainState`), its reads the worker tasks
      `meta` / `sizes` / `tile` (`worker/rain.js`, `lib("icechunk")`). The
      `rain` setting is `product/variable[/from/to]`; dates are only saved
      once the user picks their own, and a link fills the panel without
      loading. The track's eye is saved as `rain.rain`. Hover sections
      gained an `outline` (`{ divide }` / `{ key, ring }`, drawn by the
      core's outlines) and `ctx.hover.refresh()`; the tooltip lost its rain
      code. Its map hooks (`style.load`, `moveend`, divides `sourcedata`)
      left `init.js`.
    - As built: `src/plugins/nwm/` (`plugin.js`, `data.js`, `retro.js`,
      `hydro.js`, `constants.js` with the load and `RETRO_*` constants),
      worker tasks `sizes` / `hour` (`worker/nwm.js`, over the core's
      `data/workers/nwm.js`, which keeps the COMID list read for
      `data/networks.js`) and `retro` (`worker/retro.js`, `lib("zstd")`).
      New on the host: `ctx.runs.load(dataset, { label, key, bounds,
      fitView })` (`showAssembled`, source key `nwm`). `NWM_CONFIGS`,
      `NWM_SCALE`/`NWM_FILL` and the file names stay core network facts.
      The forcing provider defines the `"rain"` plot too, so precipitation
      has its plot with the rain plugin off.
12. **`forcing`.** The largest service. A track, its hydrograph provider,
    the click handler at priority 10, a hover section, the `catchment-focus` event,
    its tile/idle hooks out of `init.js`, and a variable control.
    - As built: `src/plugins/forcing/` (`plugin.js` was
      `ui/forcingpanel.js`; `store.js`, `layout.js`, `loader.js`,
      `viewport.js`, `paint.js`, `hydro.js` were `src/forcing/`;
      `constants.js` has the bucket, root, time variable and load limits;
      `state.js` has `forcingState`), worker tasks `layout` / `rows`
      (`worker/forcing.js`, over the core's `hdf5.js` and `ranges.js`).
      The `forcing-divides` fill, `FORCING_VARIABLES` / `forcingMeta` (the
      variable control reads them) and the `forcing-selected` outline stay
      core. New on the host: `ctx.clicks.add({ layers, priority, enabled,
      onClick })`, a minimal form of the table above: handlers below the
      core's reach and gage clicks, run by one map click listener
      (`onPluginClick`), highest priority first; `ctx.time.visibilityChanged()`;
      `ctx.hover.refresh({ reset })`. Search emits `catchment-focus` `{ id,
      lngLat }` once the catchment is framed. The tooltip has no forcing code
      left. Its service (`state`, `onChange`, `hasSource`, `setTimeIndex`,
      `loadLatestShortRange`, `loadViewport`) is what the sim's rain mode
      reads through `peekPlugin`, resubscribing on `onPluginsChange`.
      Not done: the panel keeps its own variable / scale / colour-map
      controls rather than `ctx.ui.variableControl`.
13. **`sim`.** Its entry, `ctx.claim("flowpaths")`, optional `forcing`, and
    map controls. Delete `simActive`/`brushActive`.
    - As built: `src/plugins/sim/` (`network.js`, `brush.js`, `rain.js`,
      `sim.worker.js` were `src/sim/`; `constants.js` has the `SIM_*`;
      `plugin.js` wires them and builds the map-bottom buttons, which left
      `index.html`). `map/claims.js` is the claim registry (`claim`,
      `claimant`, imports nothing); `promote()` claims the run's network as
      `"run"` with `clearData` as its revoke, so starting the sim clears a
      hydrofabric run without calling `clearData` itself. `ctx.claim`
      revokes the plugin's own claim when it's turned off. The brush is a
      `ctx.clicks.capture({ touch: true })`, so `onPluginClick` lost its
      brush check. `ctx.use()` now answers null for a plugin that's off,
      and `ctx.onPlugins(fn)` (the host's `onPluginsChange`, dropped when
      the plugin is turned off) is how rain mode follows the forcing
      plugin. An NWM run and the sim can be on screen together.
14. **Cleanup.**
    - `index.html` holds only the core panels, `init.js` imports no
      plugin, and `config.js`/`state.js` hold only shared things.
    - Update `CLAUDE.md`, `README.md` and `build.sh` (one worker line per
      plugin worker).
    - Add the import-rule check (a small script under `scripts/`).
    - Once every style target is reachable from a gear, replace the Map
      Styles panel with the Legend panel (`ctx.legends` plus a pencil per
      styled entry).
    - As built: `scripts/check-imports.js` (`node scripts/check-imports.js`)
      checks the leaves, core ↛ plugin, plugin ↛ plugin and that worker-side
      modules (transitively) stay in `config.js`, `data/workers/`, the DEM
      worker's modules, `vendor/` and their own plugin. `build.sh` builds
      every plugin's `worker/*.js` in its loop, plus `sim.worker.js` by
      name (it's spawned with `new Worker`, not run as a task). The
      forcing and rain CSS moved into their plugins' `panel.css`.
      `config.js` keeps what the core or more than one plugin reads
      (`FORCING_VARIABLES` / `forcingMeta` feed the core's variable
      control). Not done: the Map Styles → Legend panel swap, and the
      forcing panel's own variable controls (step 12).

## Decisions

Settled questions, with where each is written into the spec above:

- **Camera on a plain visit:** `map=` isn't remembered. A visit without a
  link starts at the default view (*Core components*).
- **Remembering visible layers:** yes, even though a remembered set
  restarts flow particles or the flood map on every visit (*Core
  components*).
- **NEXRAD station dots:** an ordinary entry, off by default (*Panels are
  settings, visibility is separate*).
- **`panelLayout`:** moves from the cookie into the store's localStorage
  as `panels`, migrated once (*The panel menu*). No preference was stated,
  so this takes the option with one storage mechanism.
- **Forcing dock:** merged into the hydrograph: one dock with several
  plots, e.g. precipitation and flow (*The dock: one hydrograph*,
  *Hydrograph*).
- **Colour map, scale and range:** stay in their data panels, through the
  variable control; never style targets (*Style targets*, *Variable
  control*).
- **Styles in links:** personal, unless ticked in the Share popover for
  that link (*Style targets*, *The Share popover*).
- **Panel markup:** `panel.html`, fetched at boot (*Folder layout*,
  *Boot*).
- **Map Styles: panel, gear, or both?** Both for now. Once every layer has
  a gear, the panel is replaced by a Legend panel whose entries each have a
  pencil to edit their style. Style controls open in a floating window
  centred on the screen (*Style targets*, *Legends*).

## Open questions

- **Lazy loading.** Deferred: no decision yet, to revisit later. If
  wanted, the manifest would need to declare boot-time contributions
  (entries, tracks, menu items, click handlers, hover sections, search
  providers, hydrograph plots) statically so they exist before `setup`
  has been imported.
