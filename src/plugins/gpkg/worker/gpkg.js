// ====================================================================
// GeoPackage reader (worker side, pure): the gpkg plugin's worker task.
//
// A GeoPackage is a SQLite file: gpkg_contents lists the feature tables,
// gpkg_geometry_columns names each one's geometry column and SRS, and every
// geometry is a "GP" header (+ optional envelope) followed by WKB. sql.js and
// proj4 come in as parameters: lib("gpkg") from the parse pool.
//
// Task: gpkg({ buffer }, { lib }) -> readGpkg's result.
//
// readGpkg(buffer, SQL, proj4) -> { layers: [{ name, count, kinds, bbox,
//   srs, geojson }] }, every coordinate reprojected to lon/lat. Attribute-only
// tables are skipped; BLOB columns are left out of the properties.
// ====================================================================

const GEOJSON_TYPES = [
  null,
  "Point",
  "LineString",
  "Polygon",
  "MultiPoint",
  "MultiLineString",
  "MultiPolygon",
  "GeometryCollection",
];

// WKB at `view`/`offset` -> { geometry, offset }. `xy(x, y)` reprojects one
// coordinate pair (and grows the bbox).
function readWkb(view, offset, xy) {
  const le = view.getUint8(offset) === 1;
  let type = view.getUint32(offset + 1, le);
  offset += 5;
  // EWKB carries Z/M (and an SRID) in flag bits; ISO WKB adds 1000s.
  let dims = 2;
  if (type & 0x20000000) offset += 4; // EWKB SRID
  if (type & 0x80000000) dims++;
  if (type & 0x40000000) dims++;
  type &= 0x0fffffff;
  if (type > 1000) {
    const iso = Math.floor(type / 1000);
    dims = iso === 3 ? 4 : 3;
    type %= 1000;
  }
  const point = () => {
    const c = xy(view.getFloat64(offset, le), view.getFloat64(offset + 8, le));
    offset += 8 * dims;
    return c;
  };
  const points = () => {
    const n = view.getUint32(offset, le);
    offset += 4;
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = point();
    return out;
  };
  const rings = () => {
    const n = view.getUint32(offset, le);
    offset += 4;
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = points();
    return out;
  };
  const parts = () => {
    const n = view.getUint32(offset, le);
    offset += 4;
    const out = [];
    for (let i = 0; i < n; i++) {
      const r = readWkb(view, offset, xy);
      offset = r.offset;
      out.push(r.geometry);
    }
    return out;
  };
  const name = GEOJSON_TYPES[type];
  let geometry;
  switch (type) {
    case 1:
      geometry = { type: name, coordinates: point() };
      break;
    case 2:
      geometry = { type: name, coordinates: points() };
      break;
    case 3:
      geometry = { type: name, coordinates: rings() };
      break;
    case 4:
    case 5:
    case 6:
      geometry = { type: name, coordinates: parts().map((g) => g.coordinates) };
      break;
    case 7:
      geometry = { type: name, geometries: parts() };
      break;
    default:
      throw new Error(`Unsupported WKB geometry type ${type}`);
  }
  return { geometry, offset };
}

// GeoPackage geometry blob -> GeoJSON geometry, or null when empty.
const ENVELOPE_BYTES = [0, 32, 48, 48, 64];
export function readGpkgGeometry(bytes, xy) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] !== 0x47 || bytes[1] !== 0x50) {
    // Not a GP header: some writers store bare WKB.
    return readWkb(view, 0, xy).geometry;
  }
  const flags = bytes[3];
  if (flags & 0x10) return null; // empty geometry
  const envelope = ENVELOPE_BYTES[(flags >> 1) & 0x07] ?? 0;
  return readWkb(view, 8 + envelope, xy).geometry;
}

// A coordinate transform to lon/lat for `srsId`, from the file's own WKT.
function makeTransform(db, srsId, proj4) {
  if (srsId === 4326 || srsId === 0 || srsId === -1) return null;
  const rows = db.exec(
    "SELECT definition, organization, organization_coordsys_id FROM gpkg_spatial_ref_sys WHERE srs_id = ?",
    [srsId],
  );
  const [definition, org, code] = rows[0]?.values[0] ?? [];
  if (String(org).toUpperCase() === "EPSG" && code === 4326) return null;
  if (!definition || definition === "undefined") {
    throw new Error(`No definition for SRS ${srsId}`);
  }
  return proj4(definition, "EPSG:4326").forward;
}

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;

function readLayer(db, { table, column, srsId }, proj4) {
  const forward = makeTransform(db, srsId, proj4);
  const bbox = [Infinity, Infinity, -Infinity, -Infinity];
  const xy = (x, y) => {
    const c = forward ? forward([x, y]) : [x, y];
    if (c[0] < bbox[0]) bbox[0] = c[0];
    if (c[1] < bbox[1]) bbox[1] = c[1];
    if (c[0] > bbox[2]) bbox[2] = c[0];
    if (c[1] > bbox[3]) bbox[3] = c[1];
    return c;
  };
  const features = [];
  const kinds = new Set();
  const stmt = db.prepare(`SELECT * FROM ${quote(table)}`);
  try {
    const names = stmt.getColumnNames();
    const geomAt = names.indexOf(column);
    while (stmt.step()) {
      const row = stmt.get();
      const blob = row[geomAt];
      const geometry = blob instanceof Uint8Array && blob.length ? readGpkgGeometry(blob, xy) : null;
      if (!geometry) continue;
      kinds.add(geometry.type);
      const properties = {};
      for (let i = 0; i < names.length; i++) {
        const v = row[i];
        if (i !== geomAt && !(v instanceof Uint8Array)) properties[names[i]] = v;
      }
      features.push({ type: "Feature", id: features.length, geometry, properties });
    }
  } finally {
    stmt.free();
  }
  return {
    name: table,
    count: features.length,
    kinds: [...kinds],
    bbox: Number.isFinite(bbox[0]) ? bbox : null,
    srs: srsId,
    geojson: { type: "FeatureCollection", features },
  };
}

export function readGpkg(buffer, SQL, proj4) {
  const db = new SQL.Database(new Uint8Array(buffer));
  try {
    const res = db.exec(
      `SELECT c.table_name, g.column_name, g.srs_id
         FROM gpkg_contents c JOIN gpkg_geometry_columns g ON g.table_name = c.table_name
        WHERE c.data_type = 'features'
        ORDER BY c.table_name`,
    );
    const tables = (res[0]?.values ?? []).map(([table, column, srsId]) => ({ table, column, srsId }));
    if (!tables.length) throw new Error("No feature tables in this GeoPackage");
    return { layers: tables.map((t) => readLayer(db, t, proj4)) };
  } finally {
    db.close();
  }
}

export async function gpkg({ buffer }, { lib }) {
  const { SQL, proj4 } = await lib("gpkg");
  return readGpkg(buffer, SQL, proj4);
}
