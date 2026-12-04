// ====================================================================
// The forcing plugin's constants (both threads import this file). ngen
// forcing files hold one (catchment × time) float64 matrix per variable,
// painted on the catchment polygons; rows are fetched on demand with HTTP
// Range requests (worker/forcing.js).
// ====================================================================
export const FORCING_BUCKET = "ciroh-community-ngen-datastream";
export const FORCING_ROOT = "forcings/";
export const FORCING_TIME_VAR = "Time"; // per-catchment epoch seconds, (ncat, nt)
// When a scattered fetch would move at least this fraction of the bytes of
// fetching every remaining row, fetch the whole variable blocks instead.
export const FORCING_WHOLE_FILE_FRACTION = 0.6;
// Loads estimated above either of these ask first.
export const FORCING_CONFIRM_BYTES = 300 * 1024 * 1024;
export const FORCING_CONFIRM_REQUESTS = 4000;
export const FORCING_FETCH_CONCURRENCY = 24;
