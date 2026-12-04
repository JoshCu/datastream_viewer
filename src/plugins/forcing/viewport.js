// ====================================================================
// The VPUs in view (from the vpu tiles) the forcing loader should fetch for.
// Catchment queries are core: map/divides.js.
// ====================================================================
import { map } from "../../state.js";
import { VPU_LAYER } from "../../config.js";

function vpuIds(features) {
  const out = new Set();
  for (const f of features) {
    if (f.properties?.vpuid) out.add(String(f.properties.vpuid));
  }
  return out;
}

export function vpusInView() {
  return vpuIds(map.queryRenderedFeatures({ layers: [VPU_LAYER] }));
}

// VPUs within `radius` px of a screen point. A box rather than the point
// itself: the VPU polygons are simplified at low zoom, so a catchment on a
// boundary can sit just inside its neighbour's polygon.
export function vpusNear(point, radius = 16) {
  return vpuIds(
    map.queryRenderedFeatures(
      [
        [point.x - radius, point.y - radius],
        [point.x + radius, point.y + radius],
      ],
      { layers: [VPU_LAYER] },
    ),
  );
}
