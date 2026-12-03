// ====================================================================
// Shared constants
// ====================================================================

// Empty "any" matches nothing — used to hide layers by default.
export const HIDDEN_FILTER = ["any"];

export const VARIABLES = {
  flow: { label: "Flow", units: "m³/s" },
  velocity: { label: "Velocity", units: "m/s" },
  depth: { label: "Depth", units: "m" },
};

// The routed variables, in display order. This is the single source of truth:
// parsers, merge, diff and the loader all iterate it rather than spelling out
// the triple. config.js is the one module workers may import, so both sides of
// the worker boundary share it.
export const VARIABLE_KEYS = Object.keys(VARIABLES);

// Parquet value columns read into a variable's slot under another name, with
// the label and units they keep (data/workers/parsers/parquet.js). A qkrig
// day's per-catchment output (outputs/qkrig/qkrig.YYYYMMDD/
// qkrig_output_YYYYMMDD.parquet: feature_id = cat-N, which is its flowpath
// wb-N's number) is kriged streamflow normalised by area.
export const PARQUET_COLUMN_ALIASES = {
  qkrig_mm_hr: { variable: "flow", label: "Streamflow", units: "mm/h" },
};

// Colour maps live in color/colormaps.js.

// Short legend suffix per color scale.
export const SCALE_LABELS = {
  linear: "linear",
  log: "log",
  sqrt: "√",
  cbrt: "∛",
  symlog: "symlog",
  quantile: "quantile",
  "quantile-classes": "quantile classes",
  jenks: "natural breaks",
};

// Flowpaths without a value at this timestep are drawn transparent, so a
// single-VPU subset shows only the loaded reaches.
export const NO_DATA_COLOR = "rgba(0, 0, 0, 0)";
export const FILL_VALUE = -9999; // t-route missing-data sentinel
// Anything at or below this is the fill value; real data is always above it.
// Tested rather than compared to FILL_VALUE directly so float round-trips
// through Float32Array can't land just shy of the sentinel and read as data.
export const FILL_THRESHOLD = FILL_VALUE + 1;
export function isValid(v) {
  return v > FILL_THRESHOLD;
}
export const FLOWPATH_FEATURE = { source: "flowpaths", sourceLayer: "flowpaths" };
// NWM v3 channel network (RouteLink v3.1.6), one feature per COMID; MLT tiles.
export const NWM_FLOWLINE_FEATURE = { source: "nwm-flowlines", sourceLayer: "flowpaths" };
// The reach networks a run can be painted on. A dataset names its network in
// `reaches` (a key here); a run without one is on the hydrofabric. Each set
// has its own line layer, an invisible fat hover layer, and an id label.
export const REACH_SETS = {
  hydrofabric: {
    key: "hydrofabric",
    feature: FLOWPATH_FEATURE,
    layer: "flowpaths",
    hoverLayer: "flowpaths-hover",
    label: (id) => `wb-${id}`,
  },
  nwm: {
    key: "nwm",
    feature: NWM_FLOWLINE_FEATURE,
    layer: "nwm-flowlines",
    hoverLayer: "nwm-flowlines-hover",
    label: (id) => `COMID ${id}`,
  },
  // A gridded run's cells (qkrig; data/workers/parsers/grid.js): a GeoJSON
  // source of one square per cell that map/grid.js fills in when the run
  // loads. `fill` marks a polygon layer (fill-color, no width); the fill is
  // its own hover layer.
  grid: {
    key: "grid",
    feature: { source: "grid-cells" },
    layer: "grid-cells",
    hoverLayer: "grid-cells",
    fill: true,
    label: (id, data) => {
      const g = data?.grid;
      if (!g) return `cell ${id}`;
      const i = id - 1;
      const lat = g.lat[Math.floor(i / g.lon.length)];
      const lon = g.lon[i % g.lon.length];
      return `cell ${lat.toFixed(2)}°, ${lon.toFixed(2)}°`;
    },
  },
};
// The network a dataset's ids belong to (hydrofabric unless it says otherwise).
export function reachSetOf(data) {
  return REACH_SETS[data?.reaches] ?? REACH_SETS.hydrofabric;
}
// The set that owns a line or hover layer id, or undefined.
export function reachSetForLayer(layerId) {
  return Object.values(REACH_SETS).find((s) => s.layer === layerId || s.hoverLayer === layerId);
}
// Current value in feature-state; the fill value means "no data".
export const RESULT_VALUE = ["coalesce", ["feature-state", "value"], FILL_VALUE];
// MapLibre-expression form of isValid(): true when the feature-state value is
// real data. Paired with RESULT_VALUE so the sentinel has one definition.
export const RESULT_IS_FILL = ["<=", RESULT_VALUE, FILL_THRESHOLD];

// Hydrofabric gage points (hydrolocations with hl_reference == "gages"). Each
// carries the flowpath it sits on in its `id` property and its USGS site
// number in `hl_uri` ("gages-<site>").
// hl_uri is "gages-<site>"; the label layer slices this prefix off in a style
// expression, so its length has to come from here rather than a counted literal.
export const GAGE_URI_PREFIX = "gages-";
export const GAGE_LAYER = "conus_gages";
// SDF triangle the gage layer draws (made in map/gages.js, recoloured per site).
export const GAGE_ICON = "gage-triangle";
// NEXRAD station dots (nexrad/sites.js); a click there picks the station, so
// it shouldn't also open a reach or forcing panel.
export const NEXRAD_SITE_LAYER = "nexrad-sites-dot";
export const GAGE_GLOW_LAYER = "conus_gages_glow";
export const GAGE_LABEL_LAYER = "conus_gages_label";
export const GAGE_FEATURE = { source: "gages", sourceLayer: "gages" };

// USGS Water Data OGC API (the post-2025 replacement for the NWIS IV service).
export const USGS_API = "https://api.waterdata.usgs.gov/ogcapi/v1";
export const USGS_FLOW_PARAM = "00060"; // discharge, ft³/s
export const CFS_TO_CMS = 0.028316846592;

// The USGS site catalog (data/usgscatalog.js): every monitoring location with
// a continuous time series, from combined-metadata, cached in IndexedDB and
// refreshed in the background once it's older than this.
export const USGS_CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
// A series that reported within this long of the catalog fetch is "active".
export const USGS_ACTIVE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
// Catalog gage dots (map/usgssites.js), drawn under the run's gage dots.
export const USGS_SITES_SOURCE = "usgs-sites";
export const USGS_SITES_LAYER = "usgs-sites";
export const USGS_SITES_LABEL_LAYER = "usgs-sites-label";
// Their density heatmap (map/usgsdensity.js).
export const USGS_DENSITY_SOURCE = "usgs-density";
export const USGS_DENSITY_LAYER = "usgs-density";
// Hydrologic unit boundaries (map/huc.js). `key` is the level's source-layer
// and its toggle in map/layerprefs.js; `minzoom` is where its tiles start.
export const HUC_SOURCE = "huc";
export const HUC_LEVELS = [
  { key: "huc2", label: "HUC 2", name: "Region", minzoom: 0, color: "#6a1b9a", width: 3 },
  { key: "huc4", label: "HUC 4", name: "Subregion", minzoom: 3, color: "#ad1457", width: 2.5 },
  { key: "huc6", label: "HUC 6", name: "Basin", minzoom: 4, color: "#d84315", width: 2 },
  { key: "huc8", label: "HUC 8", name: "Subbasin", minzoom: 5, color: "#2e7d32", width: 1.5 },
  { key: "huc10", label: "HUC 10", name: "Watershed", minzoom: 7, color: "#00838f", width: 1 },
  { key: "huc12", label: "HUC 12", name: "Subwatershed", minzoom: 8, color: "#546e7a", width: 0.75 },
];
export const hucLineLayer = (key) => `${key}-line`;
export const hucFillLayer = (key) => `${key}-fill`;
export const hucSearchLayer = (key) => `${key}-search`; // the searched-for unit's outline
// What a site observes, in priority order: a dot takes the colour of the
// first shown type it has. A parameter belongs to the first type whose
// `match` its name hits ("other" catches the rest), so order matters there
// too — e.g. "Elevation, GW" must not reach the stage pattern's elevations.
export const USGS_OBS_TYPES = [
  { key: "flow", label: "Discharge", color: "#e8175d", match: /^discharge|^stream ?flow/i },
  {
    key: "stage",
    label: "Stage / water level",
    color: "#3987e5",
    match: /gage height|stream level|lake\/res|ocean\/est|reservoir|tidal elev|^elevation, (ngvd|navd)/i,
  },
  { key: "groundwater", label: "Groundwater", color: "#8c564b", match: /, gw\b|depth lsd|groundwater|bpcorr|well/i },
  {
    key: "quality",
    label: "Water quality",
    color: "#199e70",
    match: /cond|oxygen|^ph\b|turbidity|salinity|no3|nitrate|chl|fdom|fpc|fpe|sediment|sedmnt|ssc|po4|e coli|fluoresc|diss gases/i,
  },
  { key: "temp", label: "Water temperature", color: "#f28e2b", match: /^temperature, water/i },
  { key: "velocity", label: "Velocity", color: "#17becf", match: /velocity/i },
  { key: "precip", label: "Precipitation", color: "#7b4fc9", match: /precipitation/i },
  {
    key: "weather",
    label: "Weather / soil",
    color: "#b39b00",
    match: /\bair\b|wind|humidity|solar|soil|snow|evapotrans|heat flux|illumination|radiation|cosmic|pavement|\bPAR\b/i,
  },
  { key: "other", label: "Other", color: "#8a8f98", match: /./ },
];

// Hydrograph line colors: a fixed categorical order (never cycled), checked
// for color-blind separation between neighbours on the dark panel surface.
// Each loaded run holds one slot for as long as it's loaded; runs past the
// eighth fall back to a dashed neutral line. Observations are drawn in the
// primary text ink so the reference stands apart from every model run.
export const SERIES_COLORS = [
  "#3987e5",
  "#d95926",
  "#199e70",
  "#c98500",
  "#d55181",
  "#008300",
  "#9085e9",
  "#e66767",
];
export const SERIES_OVERFLOW_COLOR = "#8899aa";
export const OBS_COLOR = "#e6edf5";
export const CURRENT_TIME_COLOR = "#ffba08";
// The timeline's clips, one hue per kind of layer (checked for colour-vision
// separation against the dock's surface).
export const TIMELINE_COLORS = { run: "#1f9fd0", forcing: "#c4861a", rain: "#2fa873", radar: "#bf68b8" };
// The NWM retrospective's line in the hydrograph: outside SERIES_COLORS so
// it never matches a loaded run's colour.
export const RETRO_COLOR = "#b39b00";

// t-route writes file_reference_time as "YYYY-MM-DD HH:MM:SS" (sometimes with
// "_" or "T" as the separator) and no timezone; it is UTC. Returns epoch ms, or
// undefined when the string is unparseable. Lives here rather than in
// data/access.js because the NetCDF parser needs it worker-side, and config.js
// is the only module workers may import.
export function refTimeMillis(raw) {
  if (typeof raw !== "string") return undefined;
  let s = raw.trim().replace(/^(\d{4}-\d{2}-\d{2})[ _]/, "$1T");
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s)) s += "Z";
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? undefined : ms;
}

// ---- Live routing sim (src/sim/) ------------------------------------
//
// A Muskingum-Cunge network over the reaches loaded on screen, routed in wasm
// (wasm/mc_route) and painted through the same feature-state "value" as a
// loaded run. See WASM_ROUTING.md.
export const SIM_DT = 300; // seconds per routing step
// Per-step multiplier on lateral inflow, so a brush deposit tapers off
// (0.97 per 5 min step ≈ a 1.9 h half-life) once the button is released.
export const SIM_QLAT_DECAY = 0.97;
// Below this flow (m³/s) a reach is drawn dry. SIM_DIRTY_EPS must stay under
// it: a reach draining to zero may be left painted at up to eps, and that
// must still read as dry.
export const SIM_WET_Q = 0.01;
export const SIM_DIRTY_EPS = 0.005;
// Fixed log colour domain (m³/s). A live sim has no dataset bounds to derive
// one from, and a domain that moved every frame would recolour the whole map.
export const SIM_Q_DOMAIN = { min: SIM_WET_Q, max: 1000 };
// Routing work allowed per batch (the sim worker runs one batch per animation
// frame). When the wet network is too big to fit the requested steps in this
// budget, the sim runs slower instead of lagging behind the map. It runs off
// the main thread, so it can take most of a 60 Hz frame.
export const SIM_FRAME_BUDGET_MS = 12;
export const SIM_DRY_COLOR = "rgba(0, 119, 187, 0.45)";
// The flowpath tiles are geometry-only, so channel parameters are guessed from
// stream order until the real flowpath-attributes are wired in. Bottom width
// bw and bankfull top width tw in metres, side slope cs (the kernel's
// z = 1 / cs), Manning's n. The compound channel is 3× tw at 2× n, and the
// bed slope is one constant.
export const SIM_S0 = 0.001;
export const SIM_CHANNEL_BY_ORDER = [
  { bw: 1.6, tw: 4, cs: 0.5, n: 0.06 }, // order 1
  { bw: 2.4, tw: 6, cs: 0.45, n: 0.06 },
  { bw: 3.5, tw: 9, cs: 0.4, n: 0.055 },
  { bw: 5.3, tw: 13, cs: 0.35, n: 0.055 },
  { bw: 7.4, tw: 19, cs: 0.3, n: 0.05 },
  { bw: 11, tw: 28, cs: 0.25, n: 0.05 },
  { bw: 14, tw: 36, cs: 0.22, n: 0.045 },
  { bw: 16, tw: 45, cs: 0.2, n: 0.045 },
  { bw: 26, tw: 70, cs: 0.15, n: 0.04 },
  { bw: 110, tw: 250, cs: 0.12, n: 0.04 }, // order 10+
];

// The DEM service (src/dem/). The source its workers read (the hillshade's,
// so the tiles are the ones the map already fetched).
export const DEM_SOURCE = "hillshadeSource";
// Deepest zoom a mosaic is built at; past the data's own depth, tiles fall
// back to their ancestors anyway.
export const DEM_MAX_ZOOM = 16;
// The raster-dem sources terrain edits (dem/terrain.js) are drawn on: the
// 3D terrain's and the hillshade's.
export const DEM_EDIT_SOURCES = ["terrainSource", "hillshadeSource"];

// Flow particles (src/flow/).
// Field size cap (cells); the zoom steps down until the view fits. Routing
// costs ~0.25 s per million cells.
export const FLOW_MAX_CELLS = 3_000_000;
// Manning's v = R^⅔ S^½ / n, with hydraulic depth R ∝ Q^0.4 and Q ∝ upstream
// area: v ∝ √S · A^0.27. Rivers run faster than their slope alone suggests.
export const FLOW_MANNING_EXP = 0.27;
// Particle lifetimes, frames: each gets a random one in this range.
export const FLOW_LIFE_FRAMES = [120, 480];
// Particles lifted this far above the terrain (m, before exaggeration).
export const FLOW_LIFT_M = 3;

// ---- NWM operational output (src/data/nwm.js) -------------------------
//
// One NetCDF-4 file per (configuration, cycle, member, valid hour) on the
// public AWS mirror, each covering every CONUS reach. Read with Range
// requests: the metadata (~110 kB) and then only the chunks of the
// variables asked for. See report.md "Operational NWM output".
export const NWM_BUCKET = "noaa-nwm-pds";
export const NWM_BASE = "https://noaa-nwm-pds.s3.amazonaws.com";
// Our variable → the file's. NWM has no depth.
export const NWM_VARIABLES = { flow: "streamflow", velocity: "velocity" };
// Every channel_rt variable is packed int32 × 0.01 with this fill. The
// attributes sit in dense attribute storage the HDF5 reader doesn't walk,
// so these come from ncdump (identical in every configuration).
export const NWM_SCALE = 0.01;
export const NWM_FILL = -999900;
// Configurations. `folder`/`file` build the object key (see data/networks.js):
//   nwm.YYYYMMDD/<folder>/nwm.tHHz.<product>.<file>.<step>.conus.nc
// `{m}` is the ensemble member. `steps` lists the step suffixes, `every` is
// the cycle interval in hours, `stride` the default time stride.
export const NWM_CONFIGS = {
  short_range: {
    label: "Short range (18 h)",
    folder: "short_range",
    product: "short_range",
    file: "channel_rt",
    every: 1,
    steps: { first: 1, last: 18, by: 1 },
    stride: 1,
  },
  medium_range: {
    label: "Medium range (10 d)",
    folder: "medium_range_mem{m}",
    product: "medium_range",
    file: "channel_rt_{m}",
    members: 6,
    every: 6,
    // Member 1 runs 240 h, members 2–6 204 h.
    steps: (m) => ({ first: 1, last: m === 1 ? 240 : 204, by: 1 }),
    stride: 3,
  },
  medium_range_blend: {
    label: "Medium range blend (10 d)",
    folder: "medium_range_blend",
    product: "medium_range_blend",
    file: "channel_rt",
    every: 6,
    steps: { first: 1, last: 240, by: 1 },
    stride: 3,
  },
  long_range: {
    label: "Long range (30 d)",
    folder: "long_range_mem{m}",
    product: "long_range",
    file: "channel_rt_{m}",
    members: 4,
    every: 6,
    steps: { first: 6, last: 720, by: 6 },
    stride: 4,
  },
  analysis_assim: {
    label: "Analysis (recent past)",
    folder: "analysis_assim",
    product: "analysis_assim",
    file: "channel_rt",
    every: 1,
    // Not a forecast: the tm00 file of each of the last `hours` cycles.
    analysis: true,
    hours: 48,
    stride: 1,
  },
};
// Loads estimated above this ask first.
export const NWM_CONFIRM_BYTES = 150 * 1024 * 1024;
// Concurrent hour files in flight (each one is a ~2–4 MB range read).
export const NWM_FETCH_CONCURRENCY = 6;

// ---- NWM retrospective 3.0 (src/data/retro.js) -------------------------
//
// chrtout.zarr: Zarr v2, every array zstd-compressed, (time × feature_id)
// chunks of 672 h × 30,000 reaches, keys `<var>/<t>.<f>`. Its feature_id is
// the operational COMID list in the same order (checked 2026-11-03), so a
// reach's column is its operational file row. Values are int32 × 0.01 with
// fill −999900, as in the operational files; time is hourly from
// RETRO_T0_MS. See report.md "Retrospective 3.0".
export const RETRO_BASE =
  "https://noaa-nwm-retrospective-3-0-pds.s3.amazonaws.com/CONUS/zarr/chrtout.zarr";
export const RETRO_VARIABLES = { flow: "streamflow", velocity: "velocity" };
export const RETRO_T0_MS = Date.UTC(1979, 1, 1, 1); // hours since 1979-02-01T01:00Z
export const RETRO_N_TIMES = 385704; // through 2023-02-01T00:00Z
export const RETRO_CHUNK_T = 672;
export const RETRO_CHUNK_F = 30000;
// Compressed chunks run ~1–6 MB depending on the feature block and period,
// so estimates HEAD each chunk rather than guess.
export const RETRO_FETCH_CONCURRENCY = 4;

// ---- Forcings (src/forcing/) -----------------------------------------
//
// ngen forcing files hold one (catchment × time) float64 matrix per
// variable, painted on the catchment polygons. Rows are fetched on demand
// with HTTP Range requests (see data/workers/forcing.js).
export const FORCING_BUCKET = "ciroh-community-ngen-datastream";
export const FORCING_ROOT = "forcings/";
export const FORCING_TIME_VAR = "Time"; // per-catchment epoch seconds, (ncat, nt)
export const DIVIDE_FEATURE = { source: "divides", sourceLayer: "divides" };
// Fill over the catchments carrying the forcing colours. Always rendered
// (transparent until a run loads) so clicks and viewport queries hit it
// whether or not the catchment outlines are toggled on.
export const FORCING_LAYER = "forcing-divides";
// Invisible VPU polygons: which forcing file(s) cover the view.
export const VPU_LAYER = "forcing-vpus";
// Outline of the catchment found by the search box (map/search.js).
export const SEARCH_LAYER = "catchment-search";
// Outlines of what the forcing / rainfall tooltip is reading
// (ui/overlaytooltip.js). The catchment's goes through feature-state, as a
// filter change would reload the divides tiles on every hover.
export const HOVER_DIVIDE_LAYER = "hover-divide";
export const HOVER_DIVIDE_STATE = "hoverOutline";
export const HOVER_CELL_SOURCE = "hover-cell";
export const HOVER_CELL_LAYER = "hover-cell";
// Ring around the gage found by the search box: a one-point GeoJSON source,
// since the gage may sit off the hydrofabric (or outside loaded tiles).
export const SEARCH_POINT_SOURCE = "search-point";
export const SEARCH_POINT_LAYER = "search-point";
export const FORCING_FILL_OPACITY = 0.75;
// Flood mapping (ui/floodpanel.js): a color-relief layer on the DEM that
// tints everything below the water level, deeper = darker.
export const FLOOD_LAYER = "flood-water";
// Depth (m) at which the water reaches its darkest colour.
export const FLOOD_DEEP_M = 10;
export const FLOOD_SHALLOW_COLOR = "rgba(90, 170, 230, 0.55)";
export const FLOOD_DEEP_COLOR = "rgba(8, 40, 110, 0.85)";
// Flood mapping from a run (src/fim/): depth = stage − HAND per DEM
// cell, drawn as an image on its own canvas source and layer.
export const FIM_SOURCE = "fim-depth";
export const FIM_LAYER = "fim-depth";
// An invisible line layer on the NWM flowlines, so their tiles load (and
// can be read for burning in) whether or not the NWM layer is shown.
export const FIM_NWM_LOADER = "fim-nwm-loader";
// The HAND mosaic's zoom (in the DEM source's tiles) follows the map's, at
// most FIM_MAX_ZOOM, stepped down to fit FIM_MAX_CELLS. Below FIM_MIN_ZOOM
// (~30 m cells for 512 px tiles at 40°N) the panel asks to zoom in: the
// reaches' channels are a cell or two wide there, and the tiles carry the
// channel attributes only from z7 anyway.
export const FIM_MIN_ZOOM = 7;
export const FIM_MAX_ZOOM = 14;
export const FIM_MAX_CELLS = 4_000_000;
// The image is one WebGL texture, so neither side may pass this.
export const FIM_MAX_SIDE = 4096;
// What one extra range request is worth in transferred bytes, when deciding
// whether to merge nearby rows into one request (data/workers/ranges.js).
export const RANGE_REQUEST_COST_BYTES = 64 * 1024;
// When a scattered fetch would move at least this fraction of the bytes of
// fetching every remaining row, fetch the whole variable blocks instead.
export const FORCING_WHOLE_FILE_FRACTION = 0.6;
// Loads estimated above either of these ask first.
export const FORCING_CONFIRM_BYTES = 300 * 1024 * 1024;
export const FORCING_CONFIRM_REQUESTS = 4000;
export const FORCING_FETCH_CONCURRENCY = 24;

// Display metadata per forcing variable, in panel order. Values stay in the
// file's units in memory and on the map; `scale`/`offset` convert them for
// display only (shown = raw * scale + offset), so colour ramps are unchanged.
// Variables not listed here still load, under their raw name.
export const FORCING_VARIABLES = {
  precip_rate: { label: "Precip rate", units: "mm/h", scale: 3600, bars: true },
  // A rate in the datastream files, identical to precip_rate (kg m⁻² s⁻¹),
  // not the hourly accumulation the GRIB name suggests.
  APCP_surface: { label: "APCP", units: "mm/h", scale: 3600, bars: true },
  TMP_2maboveground: { label: "Temperature", units: "°C", offset: -273.15 },
  SPFH_2maboveground: { label: "Specific humidity", units: "g/kg", scale: 1000 },
  PRES_surface: { label: "Pressure", units: "kPa", scale: 0.001 },
  DSWRF_surface: { label: "Shortwave down", units: "W/m²" },
  DLWRF_surface: { label: "Longwave down", units: "W/m²" },
  UGRD_10maboveground: { label: "Wind U", units: "m/s" },
  VGRD_10maboveground: { label: "Wind V", units: "m/s" },
};

export function forcingMeta(name) {
  const m = FORCING_VARIABLES[name];
  return {
    label: m?.label ?? name,
    units: m?.units ?? "",
    scale: m?.scale ?? 1,
    offset: m?.offset ?? 0,
    bars: !!m?.bars,
  };
}

// ---- Gridded rainfall (src/rain/, data/rain.js) ------------------------
//
// Icechunk stores from dynamical.org, found through STAC (their paths carry a
// version, so they aren't hardcoded). Chunks are time-major, so a map frame
// costs whole time blocks: the panel measures a load before it starts.
export const RAIN_STAC_BASE = "https://stac.dynamical.org";
export const RAIN_SOURCE = "rain-grid";
export const RAIN_LAYER = "rain-grid";
export const RAIN_CATCHMENT_LAYER = "rain-catchments";
export const RAIN_FILL_OPACITY = 0.85;
// A map load is sampled down (every Nth cell) to fit both of these.
export const RAIN_MAX_CELLS = 1_500_000;
export const RAIN_MAX_MEMORY_BYTES = 1536 * 1024 * 1024;
// Loads estimated above this ask first.
export const RAIN_CONFIRM_BYTES = 200 * 1024 * 1024;
export const RAIN_FETCH_CONCURRENCY = 6;
export const RAIN_COLOR = "#4f9fe0"; // the hydrograph's rain strip

// A rate stored in kg m⁻² s⁻¹ (≡ mm/s), shown in mm/h.
const rainRate = (label) => ({ label, units: "mm/h", scale: 3600, min: 0.1, max: 50, log: true });

// `variables`: the store's arrays, first = the default. Values stay in `units`
// once read (× `scale`); cells below `min` are transparent. `credit` is the
// provider's wording: `short` for the map's attribution, `long` for the panels.
export const RAIN_PRODUCTS = {
  mrms: {
    label: "MRMS: radar + gauges, 1 km, hourly, US",
    name: "NOAA MRMS",
    stac: "noaa-mrms-conus-analysis-hourly",
    defaultDays: 7,
    variables: {
      precipitation_surface: rainRate("Precipitation"),
      precipitation_radar_only_surface: rainRate("Radar only"),
      flash_qpe_ffg_max_surface: {
        label: "Rain ÷ flash flood guidance",
        units: "%",
        scale: 1,
        min: 25,
        max: 200,
        log: false,
      },
    },
    credit: {
      short: "NOAA MRMS from dynamical.org",
      long: "NOAA NWS NCEP MRMS data processed by dynamical.org from NOAA NCEP, NOAA Open Data Dissemination and Iowa Mesonet archives.",
      url: "https://dynamical.org/catalog/noaa-mrms-conus-analysis-hourly/",
    },
  },
  imerg: {
    label: "IMERG Late: satellite, 10 km, 30 min, global",
    name: "NASA IMERG",
    stac: "nasa-imerg-analysis-late",
    defaultDays: 7,
    variables: {
      precipitation_surface: rainRate("Precipitation"),
    },
    credit: {
      short: "NASA IMERG from dynamical.org",
      long: "NASA GPM IMERG data processed by dynamical.org from NASA GES DISC and PPS archives.",
      url: "https://dynamical.org/catalog/nasa-imerg-analysis-late/",
    },
  },
  chirps: {
    label: "CHIRPS final: gauges + satellite, 5 km, daily, land",
    name: "UCSB CHIRPS",
    stac: "ucsb-chc-chirps-analysis-final",
    // Final is released monthly, a few weeks after the month ends.
    defaultDays: 90,
    variables: {
      precipitation_surface: { label: "Precipitation", units: "mm/day", scale: 86400, min: 1, max: 100, log: true },
    },
    credit: {
      short: "UCSB CHC CHIRPS from dynamical.org",
      long:
        "UCSB Climate Hazards Center CHIRPS version 3.0 data processed by dynamical.org from the Climate Hazards " +
        "Center data archive. Funk, C., Peterson, P., Harrison, L. et al. The Climate Hazards Center Infrared " +
        "Precipitation with Stations, Version 3. Sci Data 13, 718 (2026), data https://doi.org/10.15780/G2JQ0P.",
      url: "https://dynamical.org/catalog/ucsb-chc-chirps-analysis-final/",
    },
  },
};
export const RAIN_LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";
