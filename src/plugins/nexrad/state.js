// The NEXRAD plugin's state, shared by its panel, layer and sites modules.
// Several radars can be shown at once; product, tilt and display settings are
// shared by all of them.
export const nexradState = {
  // One per station row: { key, icao, scans: [{ key, url, time }], index,
  // volume, url, points, … }. `index` is the scan picked in the row, `url`
  // the one `volume` ({ icao, site, time, moment, cuts: [{ angle, x, y, z, v }] })
  // came from; `points` is its built point cloud (layer.js).
  radars: [],
  locked: false, // stepping one radar snaps the others to its time
  hidden: false, // the timeline's eye has hidden the point clouds
  product: "REF",
  threshold: 20,
  tilt: null, // elevation angle (each radar draws its nearest cut), or null for every tilt
  exaggeration: 4,
  pointSize: 2,
  opacity: 0.8,
  fade: 0, // alpha = t^fade, t = value's position from threshold to max; 0 = off
};
