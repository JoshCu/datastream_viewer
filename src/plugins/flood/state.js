// ====================================================================
// The flood plugin's settings shared by its modules (plugin.js, fim.js,
// buildingwater.js). A leaf: imports nothing.
// ====================================================================
export const floodState = {
  // The basemap's buildings (z13+) are obstacles in the run's HAND, so water
  // goes round them, and the water's depth against each is drawn on it in
  // 3D, in either mode.
  buildings: true,
};
