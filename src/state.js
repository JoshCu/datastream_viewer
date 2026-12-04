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

// The MapLibre map instance. It's created asynchronously in map/init.js;
// `map` is a live binding, so importers see the value once setMap() runs.
export let map = null;
export function setMap(instance) {
  map = instance;
}

