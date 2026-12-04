// The flow plugin's constants. Imports nothing: the DEM worker's field task
// (worker/fieldtask.js, through cells.js) reads them too.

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
