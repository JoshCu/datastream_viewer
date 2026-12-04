// ====================================================================
// The rain plugin's state: a mode of its own, with its own clock.
// ====================================================================
export const rainState = {
  product: "mrms", // RAIN_PRODUCTS key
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
