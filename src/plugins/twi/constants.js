// The TWI plugin's constants. Imports nothing.

// DEM resolutions offered, as the zoom of 512 px DEM tiles (a 256 px source
// reads one zoom higher). Metres per cell at the equator are 78,272 / 2^z;
// the label is at 40°N.
export const TWI_RESOLUTIONS = [
  { z: 10, label: "~60 m" },
  { z: 11, label: "~30 m" },
  { z: 12, label: "~15 m" },
  { z: 13, label: "~7.5 m" },
];
export const TWI_DEFAULT_RES = 11;

// Per-catchment values are computed (and saved) only from outlines in the
// divides tiles' own maxzoom (10), never from a generalised lower zoom;
// what's computed still shows when zoomed out.
export const TWI_MIN_MAP_ZOOM = 10;
// A view needing more DEM cells than this at the chosen resolution isn't
// computed (it'd be hundreds of MB of tiles): zoom in or pick a coarser one.
export const TWI_MAX_VIEW_CELLS = 60_000_000;

// One job is one DEM worker task over a box of at most JOB_SIDE² cells
// holding the catchments that fit in it; a catchment bigger than that gets
// a box of its own, up to JOB_MAX_CELLS (else it's skipped at this
// resolution). Cells cost ~0.3 µs each, plus ~45 B of worker memory.
export const TWI_JOB_SIDE = 1536;
export const TWI_JOB_MAX_CELLS = 9_000_000;
// Cells of ground kept round each catchment in its job's box (the slope
// stencil reads a neighbour beyond its edge).
export const TWI_JOB_PAD = 4;
// DEM workers at most (each holds its own tile cache).
export const TWI_MAX_WORKERS = 3;

// A job that hasn't answered in this long is given up (its worker
// replaced): a worker killed for memory never replies.
export const TWI_JOB_TIMEOUT_MS = 120_000;

// The view field (the zones and per-cell displays): one mosaic over the
// view at a zoom tied to the map's (TWI detail below it), stepped down to
// fit. Zones need the catchment outlines, so they start at this map zoom.
export const TWI_FIELD_MAX_CELLS = 3_000_000;
export const TWI_ZONES_MIN_ZOOM = 7;
export const TWI_FIELD_LAYER = "twi-field";
export const TWI_FIELD_SOURCE = "twi-field";
// Catchment edges drawn over the zones (rgba).
export const TWI_EDGE_RGBA = [20, 20, 28, 230];

// Bins: the slider's range, and the fixed range's defaults.
export const TWI_MIN_BINS = 2;
export const TWI_MAX_BINS = 20;
export const TWI_FIXED_RANGE = [4, 16];

// Feature-state key on the `divides` source (forcings use `value`, rain
// `rain`).
export const TWI_STATE_KEY = "twi";
export const TWI_LAYER = "twi-fill";

// Bump when the computation changes: cached values from before are dropped.
export const TWI_ALGORITHM_VERSION = 2;
