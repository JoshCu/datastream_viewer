# Plugin system: open work

What's left of the plugin migration and the plugin API, after steps 0–14
(merged in #25; the step-by-step history is in git, `Plugins step N` commits).
The spec as it stands is [plugins.md](plugins.md); data-source work is in
[todo.md](todo.md). Delete items once they land, and update `plugins.md` and
`CLAUDE.md` with them.

## Unfinished migration

- [ ] **Annotations as a plugin.** `src/annotate/` and `ui/annotatepanel.js`
  are still core. Its tools take the map's clicks by hand (capture phase on
  the map container); move them onto `ctx.clicks.capture`. One layer entry
  for the annotations; images keep going through `map/images.js`'s
  `addImageResolver`. Export includes them for free, being map layers.
- [ ] **Forcing panel on the variable control.** The forcing panel still has
  its own variable / scale / colour-map controls; replace them with
  `ctx.ui.variableControl` (no plugin uses it yet, so this is also its first
  real test outside the Run panel). `FORCING_VARIABLES` / `forcingMeta` can
  then leave `config.js` if nothing core reads them.
- [ ] **Legend-only panels** (sim, flood, winds, NEXRAD, flow, rain) use the
  variable control's legend form, so every legend looks alike.
- [ ] **Map Styles → Legend panel.** Once every style target is reachable
  from a gear, replace the Map Styles panel with a Legend panel: the visible
  legends (`ui/legends.js`) in layers-menu order, a swatch for a styled
  entry that registered no legend (a HUC level), and a pencil per entry with
  a style target that opens the style window. Colour map, scale and range
  stay in the data panels.
- [ ] **More style targets**, out of their panels: flow's width and opacity,
  NEXRAD's point size / opacity / fade, forcing and rain fill opacity.
- [ ] **Core tracks' visibility isn't saved.** Plugin tracks save their eye
  in `layers=`; the run's track doesn't.
- [ ] **More shareable settings**: the forcing cycle path, NEXRAD stations,
  the flood level and reference point (`ctx.setting`). Only `nwm` and `rain`
  have components so far.
- [ ] A **`time` component** (the playhead, epoch ms) for links.
- [ ] Split the hydrograph's plot stack out into `ui/timeplot.js` when
  something else needs it.

## API gaps

- [ ] **`ctx.dem`.** Plugins call `newDemWorker()` and `ctx.url()`
  themselves (flood, flow). A `ctx.dem.run(task, req)` wrapper would hide
  the request/epoch bookkeeping both repeat.
- [ ] **Click priorities.** `ctx.clicks.add` only runs below the core's reach
  and gage clicks; the USGS sites use `ctx.clicks.own` instead of the
  priority-80 handler the draft planned. Fine until a plugin needs to sit
  above a core click.
- [ ] **Hover tooltips.** The reach, gage and flood tooltips are separate
  from the sections host; they could join it.
- [ ] **Rendering for export.** A running animation keeps the map from
  idling, so Export waits up to its timeout, and deck.gl overlays aren't in
  the image. Possible hooks: `ctx.render.onExport({ pause, resume })` for
  animated owners (particles, sim, playback), and `map/deck.js` exposing its
  canvases so Export can composite them.
- [ ] **Hydrograph**: measuring on plots other than main (Δ in each plot's
  units), and metrics for secondary plots.

## Reserved: extending a track's time window

Dragging either end of a track's clip on the timeline to cover more time,
with the plugin fetching the extra data. Not built; the shape is reserved
so it shouldn't need changes in every plugin.

```js
window: {
  current: [startMs, endMs],         // what's loaded
  available: [minMs, maxMs] | null,  // how far it could go, if known
  estimate: async ([startMs, endMs]) => bytes,
  extend: async ([startMs, endMs], { signal, onProgress }) => {},  // fetch, then sync()
},
```

- The dock draws drag handles only on tracks with `window.extend`. While
  dragging, the clip shows the new span and `estimate`'s download; dropping
  calls `extend` after a confirm above the plugin's threshold. Progress shows
  on the clip; another drag aborts through `signal`.
- A track's `times` may then grow at either end between syncs, and the dock
  must keep the playhead on the same instant. Rain frames (a list) can grow;
  the forcing store grows by catchment, not time; a run's matrices are
  fixed-size, so extending a run means a merge like the CONUS one.
- Candidates: rain, forcings (adjacent cycles), NEXRAD (more scans), NWM runs
  (adjacent cycles), qkrig days.
- Hydrograph providers' load windows (NWM retrospective, rain at a point)
  are the same idea on the chart's axis and could take the same shape.

## Open questions

- **Lazy loading.** Every enabled plugin loads at boot (heavy internals
  already load lazily: deck.gl, CDN decoders, wasm). Loading on first use
  would need the manifest to declare its boot-time contributions (entries,
  tracks, menu items, click handlers, hover sections, search providers,
  hydrograph plots) statically, so they exist before `setup` is imported.
- **Unloading at runtime.** A plugin turned off stays loaded until the next
  reload, and turning it back on in the same session waits for a reload.
  Probably fine as is.
- **Third-party plugins.** Out of scope for now: no sandbox and no versioned
  API. Revisit if someone outside the repo wants to ship one.
- **Single-file build.** `build.sh` copies each plugin's `panel.html`,
  `panel.css` and `worker/*.js` next to the html; it doesn't inline them.
  Best effort; GitHub Pages serving the repo as is is the target.
