# datastream_viewer

live demo [here](https://joshcu.github.io/datastream_viewer/)

A browser-based map viewer for [ngen-datastream](https://github.com/CIROH-UA/ngen-datastream)
t-route outputs. It browses the CIROH community S3 buckets, loads a run's
NetCDF or Parquet results directly in the browser, and paints per-reach flow /
velocity / depth on the hydrofabric flowpaths over time.

## Features

- **S3 browser** — navigate bucket → cycle → VPU folders and pick a t-route
  output file, or load an entire CONUS cycle at once.
- **qkrig** — `outputs/qkrig/qkrig.YYYYMMDD/` holds USGS streamflow kriged
  to every catchment (mm/h, 24 hours, one parquet) and onto a 200 × 200
  lat/lon grid (one NetCDF per hour). Picking a day offers both: the parquet
  is painted on the flowpaths like a t-route run, the grids as filled cells
  with the same colour scales, playback, tooltip and hydrograph.
- **NWM forecasts** — the NWM Forecast panel loads operational NWM v3
  channel output (short range, medium range per member or blended, long
  range per member, or the last 48 hours of analysis) straight from the
  public `noaa-nwm-pds` bucket. It finds the newest complete cycle, range-reads
  only the flow (and optionally velocity) chunks of each hourly file, keeps
  the reaches in view (or all of CONUS), and shows the download and memory
  cost before a big load. The run is painted on the NWM flowlines (COMID
  reaches, RouteLink attributes), a second river network with its own toggle.
- **Rainfall** — the Rainfall panel loads MRMS (radar + gauges, 1 km, hourly, US,
  from 2014), IMERG Late (satellite, 10 km, 30 min, global, from 1998) or CHIRPS
  final (5 km, daily, land, from 1981) from [dynamical.org](https://dynamical.org/catalog/)
  for the view and a date range, measuring the download first. It plays as grid
  cells or catchment means, following a run's or the forcings' clock. The
  hydrograph can add one cell's rain as a strip above any reach. Each product's
  credit is in the panel and on the map while it's shown.
- **NWM retrospective** — click any NWM reach (with or without a run loaded)
  and the hydrograph offers the NWM retrospective 3.0 (1979-02 to 2023-01)
  for a chosen date range, with its download size measured first, alongside
  the reach's USGS gage.
- **Timeline** — one playback control along the bottom of the map: a row per
  layer (run, forcings, rainfall, radars) showing where each starts and ends, one
  playhead driving them all. Drag to scrub, scroll to zoom, double-click a clip to
  frame it. The flowpaths recolor via MapLibre feature-state as reaches stream
  into view.
- **Color scales** — linear, log, sqrt, cbrt, symlog, plus quantile / quantile-class
  / Jenks natural-breaks classifications. The Run panel holds the variable,
  scale, colour range, colour map and flow units, the legend, and the run's
  min / median / p95 / max and this step's mean and total; its choices are
  remembered and go in a link (`run=velocity,log,viridis,view`).
- **Inspection** — hover tooltip, per-reach click panel, a basin-total
  curve in the run's timeline clip, and a right-click menu (forcings, hydrograph, highlight upstream
  catchments).
- **USGS gages** — every USGS site with a continuous record (~27k) is always
  on the map, coloured by what it observes (discharge, stage, groundwater,
  water quality, …). The USGS Gages panel shows/hides each type and limits
  the map by period (reporting in the last 30 days, any time, or active
  during / spanning a date range), minimum record length, drainage area and
  dams (stream gages just below a dam, within a chosen distance, or with no
  dams anywhere upstream) and routing network (sites on a NextGen flowpath or
  an NWM reach), copies or saves the shown sites as a table, and can draw them
  as a density heatmap in sites per 1000 km². Hover for station details,
  click for its record per type. The site list comes from the USGS Water Data
  API (~6 MB, ~5 s) on the first visit and is cached in the browser,
  refreshed daily in the background. The dam data isn't in that API; it's
  built offline by `bun scripts/usgs-dams.js` from the USGS station
  descriptions ("500 ft downstream of powerhouse (dam)") and GAGES-II's count
  of NID dams per watershed, into `src/plugins/usgs/usgsdams.json`. Each network's gage
  list is built the same way by `bun scripts/network-gages.js`, into
  `src/plugins/usgs/networkgages.json`.
- **HUC boundaries** — the HUC Boundaries panel draws hydrologic unit outlines,
  with a toggle per level from HUC 2 to HUC 12 (also in the layers menu, whose
  HUC heading hides and restores them all). Hover for each shown level's code
  and name. The search box finds units by name or code;
  `huc 1027` or `huc8 kansas` asks for nothing else. The list is built offline
  by `bun scripts/huc-index.js` into `hucindex.parquet`, hosted on S3 at
  `map/index/hucindex.parquet`.
- **Search** — the magnifier at the top right pops out a search box with
  suggestions as you type. Gage names match fuzzily (`fish river fort kent`,
  typos too), site numbers by prefix, and rivers as groups: `tom bigbee`
  offers the Tombigbee River with all its gages listed (upstream to
  downstream), and Enter frames and rings them all. Picking a gage flies to
  it and opens its panel (with the hydrograph if its reach is in the loaded
  run). `cat-123` / `wb-123` flies to that catchment and outlines it;
  locations come from the hydrofabric index parquet over range requests
  (~10 MB on the first search of a session, ~2 MB after).
- **Forcings** — pick an ngen forcing cycle from S3 (or drop forcing `.nc`
  files) and paint any forcing variable on the catchments over time. Nothing is
  downloaded whole: the file layout is read in-browser and only the rows for
  the catchments in view ("Load viewport"), a whole VPU ("Load VPU") or a
  clicked catchment are fetched with HTTP range requests, then cached. Clicking
  a catchment plots all its forcing variables.
- **NEXRAD radar (3D)** — pick a date, then one or more stations and a scan
  time for each from the public NOAA NEXRAD Level II archive
  (`unidata-nexrad-level2`), and see each whole volume scan as a deck.gl point
  cloud, each gate at its beam height. With the lock on, stepping one station
  moves the others to their scan nearest its time. Choose reflectivity /
  velocity / ZDR / CC, one tilt or all, a minimum value, and the vertical
  exaggeration, point size and opacity. Station dots (WSR-88D and TDWR) are
  "Radar stations" in the layers menu; click one to add it. The files are
  bzip2-decoded in the worker pool.
- **Flow particles** — "Particles" in the layers menu; the panel holds its
  settings. A wind-map-style animation of surface runoff. Rain
  falls evenly over the view and runs downhill on the map's own DEM tiles (the
  hillshade's raster-dem source, decoded in a worker). Pits and flats are
  filled (Priority-Flood) so water always drains, and flow accumulation
  makes the particles collect into the drainage network, so the rivers draw
  themselves. Speed follows √slope, and in Manning mode upstream area too.
  Colour shows upstream area or speed. The field is re-routed for the view after
  each move (coarse first, then full resolution), and tiles past the DEM's
  coverage fall back to their nearest coarser ancestor. Works pitched, on the
  3D terrain. Steps on the GPU (WebGPU compute) or the CPU, selectable.
  With buildings in the terrain (below), zoomed in to them (z13+), the
  water runs round them and off their roofs.
- **Buildings in the terrain** — "Buildings in the terrain" under Base map
  in the layers menu (off by default). The basemap's buildings are burned
  into the DEM itself, so the 3D terrain, the hillshade, the flow particles
  and both flood maps see one surface; the basemap's own 3D buildings are
  hidden meanwhile. Only where the building tiles have loaded (map zoom
  13+), and walls are as sharp as the DEM's cells (~1 m at z17).
- **Particle erosion** — "Erode the terrain" in its panel (which shows the
  particles). The flow particles carry momentum and share speed
  with their neighbours, so river water drags slow hillslope water along.
  Speed lost against the ground (a turn, a head-on stop) erodes it, less on
  steeper (rockier) ground; particles carry the material and drop it as they
  go and at the sea. Every few seconds the erosion is written into the map's
  own DEM tiles (3D terrain and hillshade, re-encoded in a worker and served
  through a MapLibre protocol) and the flow is rerouted over it. Brushes
  raise or lower the terrain or rain particles into one spot.
- **Wetness index (TWI)** — "Wetness index (TWI)" in the layers menu; the
  panel holds its settings. The topographic wetness index, ln(a / tan β),
  computed in the browser from the map's own DEM tiles, shown three ways:
  one value per hydrofabric catchment (mean or median, at a chosen
  resolution, built up as you pan and kept in IndexedDB); **zones within
  each catchment** (each cell binned by its rank in its own catchment,
  TOPMODEL-style, with the catchment edges outlined); or per cell. Zones and
  per-cell follow the map's zoom like the flow particles, so they work
  zoomed far out (as an approximation on coarser cells). All of them bin
  into 2–20 colours (slider): quantile, equal interval or a fixed range,
  any colour map, optionally reversed; the hover shows the values.
- **Flood mapping** — "Water level" or "Flood map (run)" in the layers menu:
  either a flat water level over the 3D terrain, or
  flooding from the loaded run: height above nearest drainage (HAND) is
  computed for the view from the map's DEM tiles with the NWM flowlines burned
  in (a half-resolution preview first). Each timestep gives a reach a depth —
  an NWM run's flow ÷ velocity through its RouteLink channel (trapezoid +
  floodplain), or an ngen run's t-route depth on the flowpath at the reach's
  outlet, via the NextGen ↔ NWM crosswalk — and cells whose HAND is below the
  stage above bankfull (or the bed) are tinted by depth, on the GPU (WebGL2)
  where available. Follows the timeline; hover for HAND, the reach and the
  depth. With buildings in the terrain, the run's water routes round them
  (a footprint floods only once the water is over its roof), and the flat
  level stands against their walls up to its surface.
- **Winds aloft** — Open-Meteo's hourly pressure-level winds (1000–250 hPa)
  for the map centre or a right-clicked point, as a time–height grid of
  arrows coloured by speed, with an hour's table of height, speed, direction
  and temperature.
- **Hydrograph** — clicking a reach or USGS gage opens a D3 hydrograph of that
  reach from every loaded run (each uploaded file plus the latest S3 load),
  with the gage's observed discharge when there is one. Toggle/isolate lines
  from the legend, scroll to zoom, drag to zoom to a range, shift-drag to pan,
  and hover for a readout of every line. KGE / NSE / r / PBIAS / RMSE are
  scored for each run against the observations and for any chosen pair of
  lines (with an optional A − B diff strip), over the visible time window.
- **Export image** — render an area at any zoom to a PNG, whatever the
  screen size, with a title, a frame labelled in lon/lat (decimal or
  degrees-minutes-seconds), Web Mercator or UTM coordinates, a grid at an
  automatic or chosen step, and a north arrow, scale bar and legend, each in
  a chosen corner, with an optional drop shadow. The panel shows the map's
  live zoom beside the export's.
- **Annotate** — draw on the map: labelled markers (pin or icon badges), text
  boxes, freehand strokes, lines, arrows, rectangles, circles and polygons,
  with colour, width, dashes, fill and text size. Select and drag to move,
  undo/redo, length and area of the selected mark. Marks are map layers, so
  exported images include them; they're kept in the browser and can be saved
  to or loaded from GeoJSON.
- **Live routing (experimental)** — a Muskingum-Cunge "paintbrush": hold the
  mouse over rivers to add lateral inflow and watch it route downstream live.
  The kernel is [rs_route](https://github.com/CIROH-UA/rs_route)'s, compiled to
  WebAssembly; the network is whatever flowpath tiles are loaded, with channel
  parameters guessed from stream order. See `WASM_ROUTING.md`.

## Running

It's a static site with no build step, but it **must be served over HTTP(S)** —
it uses ES modules and a module Web Worker, which browsers won't load from
`file://`. Any static server works:

```sh
bun serve.js            # or: PORT=3000 bun serve.js
# then open http://localhost:8000/
```

`serve.js` is a small Bun static server for this folder. If you don't have Bun,
`python3 -m http.server 8000` works too.

The live-routing kernel is Rust (`wasm/mc_route`), but its wasm-pack output is
committed in `src/vendor/mc_route/`, so you only need Rust if you change it:

```sh
cargo test --manifest-path wasm/mc_route/Cargo.toml   # incl. parity vs rs_route
./build-wasm.sh                                       # rebuild src/vendor/mc_route/
```

Third-party libraries (MapLibre GL, PMTiles, D3) load from CDNs via `<script>` tags
in `index.html`; the data-parsing libraries (jsfive for NetCDF/HDF5, hyparquet
for Parquet) are imported on demand inside the parse worker.

You can deep-link to a location with `?bucket=<name>&path=<prefix>`.

## Project structure

Everything runs client-side. `src/main.js` is a thin entry point; the rest is
split into focused ES modules.

```
index.html                    markup + CDN scripts; loads src/main.js as a module
docs/
  plugins.md                  the plugin spec: how to write a plugin, and what ctx gives it
  plugin_todo.md              what's left of the plugin migration and API
  todo.md                     open work on data sources and modes
  report.md                   NWM forecast / retrospective / FIM formats, measurements and design
scripts/
  usgs-dams.js                builds src/plugins/usgs/usgsdams.json (gages below dams / with none upstream)
  huc-index.js                builds hucindex.parquet (every HUC's code, name, bounds) for S3
  network-gages.js            builds src/plugins/usgs/networkgages.json (gages on each routing network)
  export-gages.js             exports the USGS gage layer to a GeoPackage for desktop GIS
  check-imports.js            checks the import rules (core ↛ plugins, plugin ↛ plugin, pure workers)
src/
  main.js                     entry point — calls init() once the DOM is ready
  config.js                   shared constants (palette, variables, sentinels)
  state.js                    mutable singletons: state, s3State, and the map instance
  units.js                    flow display units (m³/s or ft³/s), remembered in localStorage
  map/
    basemap-style.js          merges the hydrofabric layers into the base style, with the plugin slots
    init.js                   creates the map, binds map + DOM event listeners
    paint.js                  results paint expression + per-reach feature-state
    grid.js                   a gridded (qkrig) run's cells as a GeoJSON fill layer
    statepainter.js           on-screen feature-state painter (reaches + catchments)
    interactions.js           hover tooltip, click info, catchment click, upstream highlight; base + network layer entries
    layers.js                 layer entries + groups (the layers menu's rows), on the `layers` setting
    controls.js               map buttons: 3D terrain + hillshade (their entries' eyes), report an issue
    settled.js                "the camera stopped moving": the first idle after a move
    capture.js                pointer captures: the map's left button for one owner (ctx.clicks.capture)
    deck.js                   deck.gl loader + one MapboxOverlay per mode (NEXRAD, flow particles)
    credits.js                the map's attribution, plus a credit per overlay on show
    search.js                 search box + suggestions: gages, river groups, catchments
    divides.js                catchments by place: under a point, in view (core divides query)
    images.js                 the map's one missing-image resolver, shared by gages and annotations (leaf)
  color/
    colormaps.js              shared colour maps (sequential, diverging)
    scales.js                 continuous transforms (log, sqrt, symlog, …), signed for diffs
    breaks.js                 quantile / Jenks class breaks
    expressions.js            MapLibre color + width paint expressions
  s3/
    client.js                 S3 listing: fetch + XML parsing only (no DOM)
    browser.js                folder/breadcrumb/file-picker UI
  data/
    access.js                 valueAt/seriesAt accessors + derived-value cache
    sources.js                registry of loaded runs + active-dataset events
    metrics.js                series alignment + KGE / NSE / PBIAS / … (pure)
    usgs.js                   USGS gage metadata + observed discharge client
    namematch.js              name normalization + match scoring for search (USGS, HUC; pure leaf)
    diff.js                   A − B diff of two loaded runs
    networks.js               core network facts: NWM file names, COMID table, NextGen crosswalk (IndexedDB)
    loader.js                 load orchestration + the parse/merge worker pool
    workers/
      parse.worker.js         module worker hosting the parsers, merge and plugins' worker tasks
      merge.js                mergeDatasets + bounds (worker-side, pure)
      hdf5.js                 async HDF5 layout reader: forcing files + chunked NWM output (pure)
      ranges.js               byte-range fetcher (URL or File) + row-run planning (pure)
      nwm.js                  NWM channel_rt reads over range requests: COMID list, sizes, hours (pure)
      retro.js                retrospective zarr chunk reads + column extraction (pure)
      hfindex.js              hydrofabric index lookups: catchment id → lon/lat (pure)
      crosswalk.js            NextGen ↔ NWM crosswalk: each COMID's outlet wb-N (pure)
      parsers/
        netcdf.js             NetCDF4/HDF5 parser (worker-side, pure)
        grid.js               qkrig hourly lat/lon grid → one dataset of cells
        parquet.js            Parquet parser (worker-side, pure)
  ui/
    dom.js                    shared row/button builders + escaping (leaf)
    playback.js               the timeline's play/pause loop
    timeline.js               every layer's clock on one axis: tracks, playhead, seek, step
    timelinedock.js           the timeline dock: clips, ruler, zoom, scrubbing
    panels.js                 collapsing panels, a link's highlight, status lines
    runpanel.js               the Run panel: features / steps / reference, and the run's variable control
    variablecontrol.js        variable buttons, scale, range, colour map, units, legend, stats (any owner)
    settings.js               the settings store: URL → saved → default, per-component set/note
    sharepanel.js             Share popover: pick settings, copy a link to this view
    layersmenu.js             the layers menu at the map's bottom left: an eye per layer entry
    stylewindow.js            one style target's controls in a centred window (a layers-menu gear)
    styleadvanced.js          a style target's layers as editable style JSON (the advanced section)
    panelsettings.js          show/hide + reorder the panels (the `panels` setting); plugin on/off switches
    files.js                  the window's file-drop host: each dropped file to its acceptor
    legends.js                the map's key: every visible colour ramp (Export draws them)
    overlaytooltip.js         hover tooltip for plugins' sections (forcing, rain, HUC) + catchment / cell outline
    colormap.js               colour-map picker shared by the run and forcing panels
    time.js                   setTimeIndex() + current-timestep readout
    infopanel.js              reach click info panel
    gagepanel.js              gage click info panel (USGS station details)
    hydrograph.js             D3 hydrograph dock: a plot stack fed by providers, zoom, metrics
    hydrocore.js              the core's hydrograph providers: loaded runs, USGS observations
    hydrosection.js           builders for providers' side-panel sections
    contextmenu.js            map right-click menu
    sliders.js                range inputs bound to settings keys, kept in step across panels
    annotatepanel.js          Annotate panel: tools, style of the selected / next mark, undo, GeoJSON
  plugins/
    host.js                   the plugin host: boot, panels, ctx (docs/plugins.md)
    index.js                  the plugins the app knows, in sidebar order
    forcing/                  forcings: plugin.js (panel: source, load buttons, controls; track, catchment
                              click, right-click item, hover section, service), store.js (sparse catchment
                              store + change events), layout.js (layout scan + IndexedDB cache), loader.js
                              (viewport / VPU / catchment loads), viewport.js, paint.js (catchment fill +
                              feature-state, its clock), hydro.js (a catchment's forcings in the hydrograph),
                              constants.js, state.js, worker/forcing.js (row fetch/decode over ranges)
    nwm/                      NWM forecasts: plugin.js (NWM Forecast panel, the `nwm` setting), data.js
                              (newest cycle, load plan, run → ctx.runs.load), retro.js + hydro.js (the
                              retrospective's hydrograph section), constants.js, worker/nwm.js (sizes,
                              hours) + worker/retro.js (zarr chunks → one reach)
    rain/                     rainfall: plugin.js (panel, `rain` setting, track, hover section), map.js
                              (canvas cells or catchment means, its clock), data.js (STAC, load plans
                              from shard indexes, grid + point reads), hydro.js (rain at a point),
                              credit.js, constants.js, state.js, worker/rain.js (Icechunk reads)
    winds/                    winds aloft: manifest, panel.html/css, plugin.js (panel, marker,
                              right-click item, service), openmeteo.js (fetch + cache,
                              interpolation), compass.js
    export/                   Export Image: plugin.js (area box, zoom, furniture, render),
                              export.js (map image at a zoom + furniture), exportgrid.js
                              (coordinate frames + grid lines, pure)
    nexrad/                   NEXRAD radar: plugin.js (date, per-station scan rows + lock, display
                              controls, tracks), source.js (listings, download, worker fan-out,
                              tilt merge), layer.js (a deck.gl PointCloudLayer per radar),
                              products.js, sites.js (station dots, click to pick), stations.json,
                              state.js, worker/nexrad.js + bzip2.js (Level II records → gates)
    usgs/                     USGS gages: plugin.js (panel, catalog load, service, search provider),
                              catalog.js (IndexedDB cache, river groups, fuzzy search), sites.js
                              (site dots + labels, filtered/coloured by type), density.js (heatmap),
                              info.js (station panel), search.js (river groups + sites),
                              dams.js + usgsdams.json, networkgages.js + .json, constants.js,
                              worker/usgscatalog.js (the catalog fetch, a parse-pool task)
    flow/                     flow particles: plugin.js (panel, the Particles entry, the service
                              erosion drives), state.js (flowState + erosionState), field.js
                              (which DEM box/zoom to route; coarse → fine), cells.js (per-cell
                              record + colour, pure), particles.js (sim + deck.gl trails; CPU
                              step), gpusim.js (the step as a WebGPU compute shader), debug.js,
                              worker/fieldtask.js (DEM task: route + pack)
    erosion/                  particle erosion: plugin.js (panel, on flow's service), brush.js
                              (raise / lower / rain brushes)
    twi/                      wetness index: plugin.js (panel, displays, the entry, `twi` setting,
                              legend, hover), compute.js (per-catchment: catchments in view →
                              jobs on a DEM worker pool), cache.js (IndexedDB), paint.js
                              (catchment fill, state painter), field.js + fieldpaint.js (the
                              view field for zones / per cell: plan, canvas image), bins.js,
                              worker/twi.js (rasterize, fill, MFD, stats, ranks; pure),
                              worker/twitask.js (DEM tasks)
    flood/                    flood mapping: plugin.js (panel, flat water level, reference pick,
                              hover readout), fim.js (the run's flood map: HAND per view, depth
                              image per timestep), hand.js (burn-in + HAND, pure), stage.js,
                              gpupaint.js (WebGL2 depth image), worker/handtask.js (DEM task)
    huc/                      HUC boundaries: huc.js (per-level layers + entries + style targets,
                              the units under a point, the searched-for outline), plugin.js
                              (panel, hover section, search provider), hucindex.js (units by
                              name or code), worker/hucindex.js (names + bounds tasks)
    gpkg/                     GeoPackages: plugin.js (panel, drops, menu sub-group per package,
                              session style target per table), gpkg.js (packages on the map),
                              worker/gpkg.js (sql.js + proj4 reader, a parse-pool task)
    sim/                      live routing: plugin.js (wiring, map-bottom buttons), network.js
                              (reach collection, step loop, flowpaths claim, paint + panel),
                              sim.worker.js (owns the wasm Network), brush.js (lateral-inflow
                              brush, a pointer capture), rain.js (forcing precipitation → per-reach
                              qlat, looped), constants.js
  annotate/
    store.js                  annotations as GeoJSON features, selection, undo/redo, saved in localStorage
    layers.js                 the annotation source + layers, arrowheads, picking
    tools.js                  pointer input per tool, taking the map's clicks while one is on
    icons.js                  marker, arrowhead and text-box images drawn on demand
  dem/                        the DEM service, shared by flow particles, erosion and flood
    source.js                 the DEM source's tiles, the view as a box to build over
    worker.js                 newDemWorker(): one DEM worker per user
    dem.worker.js             mosaics for task modules (field, hand); edited map tiles
    mosaic.js                 DEM tile LRU, mosaic with ancestor fallback, terrain edits added
    tileio.js                 DEM tile fetch + decode (fingerprint-safe)
    route.js                  DEM routing: Priority-Flood fill, accumulation, flow direction (pure)
    deltas.js                 terrain-edit deltas: resampling onto a grid, DEM + PNG encoding (pure)
    buildings.js              "Buildings in the terrain" switch, the basemap's footprints packed for
                              the DEM worker
    footprints.js             building footprints rasterized onto a tile or mosaic (pure)
    terrain.js                terrain-edit store, flowdem:// protocol (edits + buildings), tile refresh
  vendor/
    mc_route/                 wasm-pack output of wasm/mc_route (committed)
wasm/
  mc_route/                   Rust crate: vendored rs_route MC kernel + Network
```

### How data flows

1. `s3/browser.js` lists folders (`s3/client.js`) and hands a VPU's parquet file
   URLs to `data/loader.js`.
2. `loader.js` dispatches parsing to a bounded pool of module workers
   (`parse.worker.js`). Each worker fetches and decodes a file into
   feature-major `Float32Array` matrices; a multi-file VPU or CONUS load fans
   the files across the pool and merges them in a worker.
3. The parsed matrices are **transferred** (not copied) back to the main thread,
   which owns them from then on — so recoloring per timestep reads them
   synchronously without touching the worker again.
4. `loader.js` promotes the run to `state.data` and announces it
   (`emitActiveDatasetChange`); map, panels, gages and the timeline each
   react to that event rather than being driven from the loader.
5. `map/paint.js` sets a paint expression once per variable/scale
   (`color/expressions.js`) and updates only the on-screen reaches' feature-state
   as the timestep or viewport changes. Seeks all go through
   `setTimeIndex()` in `ui/time.js`.
