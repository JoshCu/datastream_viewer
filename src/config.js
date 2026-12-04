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
export const GAGE_GLOW_LAYER = "conus_gages_glow";
export const GAGE_LABEL_LAYER = "conus_gages_label";
export const GAGE_FEATURE = { source: "gages", sourceLayer: "gages" };

// USGS Water Data OGC API (the post-2025 replacement for the NWIS IV service).
export const USGS_API = "https://api.waterdata.usgs.gov/ogcapi/v1";
export const USGS_FLOW_PARAM = "00060"; // discharge, ft³/s
export const CFS_TO_CMS = 0.028316846592;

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

// The DEM service (src/dem/). The source its workers read (the hillshade's,
// so the tiles are the ones the map already fetched).
export const DEM_SOURCE = "hillshadeSource";
// Deepest zoom a mosaic is built at; past the data's own depth, tiles fall
// back to their ancestors anyway.
export const DEM_MAX_ZOOM = 16;
// The raster-dem sources terrain edits (dem/terrain.js) are drawn on: the
// 3D terrain's and the hillshade's.
export const DEM_EDIT_SOURCES = ["terrainSource", "hillshadeSource"];

// ---- NWM operational output (data/networks.js, plugins/nwm/) ----------
//
// One NetCDF-4 file per (configuration, cycle, member, valid hour) on the
// public AWS mirror, each covering every CONUS reach. Read with Range
// requests: the metadata (~110 kB) and then only the chunks of the
// variables asked for. See docs/report.md "Operational NWM output".
export const NWM_BUCKET = "noaa-nwm-pds";
export const NWM_BASE = "https://noaa-nwm-pds.s3.amazonaws.com";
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

// ---- Catchments and forcings ------------------------------------------
//
// The catchment fill is core (clicks, viewport queries); the forcing plugin
// (plugins/forcing/) paints it. Its variables' display metadata below is
// shared with the variable control.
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
// What one extra range request is worth in transferred bytes, when deciding
// whether to merge nearby rows into one request (data/workers/ranges.js).
export const RANGE_REQUEST_COST_BYTES = 64 * 1024;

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

