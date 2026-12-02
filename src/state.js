// ====================================================================
// Shared mutable singletons
//
// This module is a dependency leaf: it imports nothing, so every other
// module can import it without risking an import cycle.
// ====================================================================

// S3 Browser State
export const s3State = {
  currentBucket: "ciroh-community-ngen-datastream",
  pathSegments: ["outputs"],
  currentPath: "outputs/",
  // URLs of the t-route files listed for the selected VPU (the "Load Files"
  // button loads every parquet one among them).
  vpuFiles: [],
  // [{ label, urls }] when the folder offers alternatives (a qkrig day: its
  // parquet or its hourly grids); the file picker chooses. Else null.
  fileChoices: null,
  isLoading: false,
  maxNavigationDepth: 6,
  // The VPU_* folders currently listed, if any (drives the CONUS button).
  vpuFolders: [],
  // Set once the user navigates the browser (or arrives via a bucket/path
  // link); until then the URL doesn't advertise the default bucket.
  used: false,
};

// Application state. state.data holds the loaded run entirely in memory as
// feature-major typed arrays (the compact "arrow" layout used by the
// map_app results viewer): matrix[featureRow * nTimes + timeIndex].
export const state = {
  data: null,
  variable: "flow",
  timeIndex: 0,
  isPlaying: false,
  playSpeed: 2, // timeline steps per second (ui/playback.js)
  scale: "linear", // color scale: linear | log | sqrt | cbrt | symlog | ...
  colorRange: "view", // fit the colour scale to: "view" (reaches on screen) | "run"
  // Colour map ids (color/colormaps.js), one for ordinary runs and one for
  // diffs, so switching between them keeps each choice.
  colormap: "icefire",
  diffColormap: "rdbu",
  hoveredId: null,
  lastClickedDivide: null,
  // Live routing sim (src/sim/). While simActive the sim owns the flowpaths
  // paint and feature-state instead of a loaded run; while brushActive, left
  // clicks on the map deposit water rather than select things.
  simActive: false,
  brushActive: false,
};

// Forcings (src/forcing/). Independent of state.data: a t-route run can sit
// on the flowpaths while forcings are painted on the catchments.
export const forcingState = {
  // Where rows come from: one entry per forcing file, keyed by VPU id for an
  // S3 cycle (url sources) or by a local key for dropped files. Each is
  // { key, vpu, label, source: { url } | { file }, layout, rowOf, loaded }
  // with layout/rowOf/loaded filled in once the file's layout is known.
  files: new Map(),
  sourceLabel: null, // the cycle path or the dropped file names
  run: null, // the ForcingRun (forcing/store.js) once any rows have loaded
  visible: true, // off: the panel's icon has hidden the colours
  variable: null,
  scale: "linear",
  colormap: "icefire",
  timeIndex: 0,
  busy: false,
};

// NEXRAD Level II point cloud (src/nexrad/). Drawn by a deck.gl overlay,
// independent of both the t-route run and the forcings.
// Several radars can be shown at once; product, tilt and display settings are
// shared by all of them.
export const nexradState = {
  // One per station row: { key, icao, scans: [{ key, url, time }], index,
  // volume, url, points, … }. `index` is the scan picked in the row, `url`
  // the one `volume` ({ icao, site, time, moment, cuts: [{ angle, x, y, z, v }] })
  // came from; `points` is its built point cloud (nexrad/layer.js).
  radars: [],
  locked: false, // stepping one radar snaps the others to its time
  hidden: false, // the panel's icon has hidden the point clouds
  product: "REF",
  threshold: 20,
  tilt: null, // elevation angle (each radar draws its nearest cut), or null for every tilt
  exaggeration: 4,
  pointSize: 2,
  opacity: 0.8,
  fade: 0, // alpha = t^fade, t = value's position from threshold to max; 0 = off
  birdRange: 80, // km: bird mode's points stop this far from the radar
};

// Flow particles (src/flow/, ui/flowpanel.js): surface runoff traced down the
// DEM. The panel's settings; `field` is the routed DEM mosaic the particles
// move on (flow/field.js), null until the first one lands.
export const flowState = {
  active: false, // the panel is open
  count: 20000, // particles
  speed: 1.5, // on-screen speed, css px per frame at the field's typical speed
  momentum: 0, // share of its heading a particle keeps per frame (0 = follows the field exactly)
  trail: 50, // positions kept per particle
  width: 2, // line width, px
  opacity: 0.35,
  speedModel: "manning", // "slope": v ∝ √S; "manning": v ∝ √S · A^FLOW_MANNING_EXP
  colorBy: "acc", // "acc" (upstream area) | "speed"
  colormap: "blues",
  detail: -1, // field zoom relative to the map's: -2 coarse, -1 normal, 0 fine
  debug: "off", // overlay: "off" | "rgb" (raw DEM tiles) | "dir" (routed direction grid)
  compute: "gpu", // "gpu": WebGPU compute shader when available | "cpu"
  field: null,
};

// Particle erosion (src/flow/, ui/erosionpanel.js): settings for the flow
// particles' interaction and erosion, and the terrain brushes. Applies only
// while the panel is open (`active`); terrain edits stay until reset.
export const erosionState = {
  active: false,
  range: 8, // css px: particles about this close share their speed
  transfer: 0.1, // share of the gap to the neighbours' mean speed closed per frame
  rate: 0.05, // m eroded per unit of speed lost (1 = a typical particle's speed)
  hardness: 2, // steeper ground resists: erodibility 1 / (1 + hardness · slope / 5%)
  deposit: 0.002, // m of carried sediment dropped per frame
  interval: 2, // s between applying erosion to the terrain and rerouting
  tool: "none", // brush: "none" | "raise" | "lower" | "rain"
  size: 80, // brush diameter, css px
  strength: 20, // m a second raised or lowered at the brush centre
  rain: null, // { x, y, r } (Mercator) while the rain brush is held
};

// The MapLibre map instance. It's created asynchronously in map/init.js;
// `map` is a live binding, so importers see the value once setMap() runs.
export let map = null;
export function setMap(instance) {
  map = instance;
}

// Gridded rainfall (src/rain/): a mode of its own, with its own clock.
export const rainState = {
  product: "mrms", // config.RAIN_PRODUCTS key
  variable: "precipitation_surface",
  colormap: "icefire",
  display: "cells", // "cells" | "catchments"
  visible: true, // off: the panel's icon has hidden the layer
  // The load on the map: { product, variable, info, time (epoch ms), nT, ny,
  // nx, frames: Float32Array [t][row][col], lat0, dLat, lon0, dLon (the grid's
  // first row and column centres and steps) }, or null.
  grid: null,
  timeIndex: 0,
};
