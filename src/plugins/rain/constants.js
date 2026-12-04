// ====================================================================
// The rain plugin's constants.
// ====================================================================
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
