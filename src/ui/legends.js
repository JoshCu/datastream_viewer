// ====================================================================
// The map's key (ctx.legends in plugins/host.js): every colour ramp that's
// on the map registers a legend, and the Export panel (or a later Legend
// panel) lists the visible ones.
//
//   const l = addLegend({
//     id, title,                    // "Flow (m³/s)"
//     min, max,                     // end labels (strings or numbers)
//     colors,                       // CSS colours, low to high
//     labels,                       // optional: [text] spread along the ramp
//     stepped,                      // optional: true for bins, drawn as solid blocks
//     visible: () => bool,
//     style,                        // optional: a style target key (the pencil)
//   });
//   l.remove();
//
// Fields may be getters, so a legend that follows its layer's settings
// needs no updating.
// ====================================================================

const legends = new Map(); // id -> legend

export function addLegend(legend) {
  if (legends.has(legend.id)) throw new Error(`Legend ${legend.id} registered twice`);
  legends.set(legend.id, legend);
  return { remove: () => legends.delete(legend.id) };
}

export const legendList = () => [...legends.values()];

// The legends showing now, in registration order.
export const visibleLegends = () => legendList().filter((l) => !l.visible || l.visible());
