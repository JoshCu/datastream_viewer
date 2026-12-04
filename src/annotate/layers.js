// ====================================================================
// Drawing the annotations: one GeoJSON source and a layer per kind of mark,
// on top of the style. Being ordinary map layers, they come along in the
// Export Image render.
//
// Everything about a mark's look is a property on its feature, read by the
// layers' expressions, so changing a colour is a setData, not a restyle.
// Arrowheads are extra point features made here from each arrow's last
// segment. Images come from annotate/icons.js on demand.
//
// A mark's sizes may be ground distances (`unit`), which are pixels that
// double per zoom level. sourceData() gives every feature each size as a
// pair: `_<s>p`, px whatever the zoom, and `_<s>g`, px at zoom 0, and
// zsize() makes px = p + g·2^zoom from them, with a stop per integer zoom
// (symbol sizes are packed per tile zoom, so one 0–24 span would overflow).
// ====================================================================
import { map } from "../state.js";
import { addImageResolver } from "../map/images.js";
import { annotImage } from "./icons.js";
import {
  ICON_BASE_PX,
  UNIT_METRES,
  annotLat,
  annotations,
  annotDraft,
  mercX,
  mercY,
  metresPerPx0,
  onAnnotChange,
  selectedId,
} from "./store.js";

const SOURCE = "annot";
export const ANNOT_FILL = "annot-fill";
export const ANNOT_LINE = "annot-line";
export const ANNOT_DASHED = "annot-line-dashed";
export const ANNOT_ARROW = "annot-arrowhead";
export const ANNOT_MARKER = "annot-marker";
export const ANNOT_TEXT = "annot-text";
const SEL_LINE = "annot-selected-line";
const SEL_POINT = "annot-selected-point";

// Layers whose features can be picked, topmost first in qRF's answer.
export const ANNOT_PICK_LAYERS = [ANNOT_TEXT, ANNOT_MARKER, ANNOT_ARROW, ANNOT_DASHED, ANNOT_LINE, ANNOT_FILL];
const ALL_LAYERS = [ANNOT_FILL, ANNOT_LINE, ANNOT_DASHED, ANNOT_ARROW, SEL_LINE, ANNOT_MARKER, ANNOT_TEXT, SEL_POINT];

const DRAFT_AID = -1;
const SELECT_COLOR = "#00d4ff";
const FONT = ["Noto Sans Regular"];
const NOT_POINT = ["!=", ["geometry-type"], "Point"];

let visible = true;

// The arrowhead at an arrow's end, pointing along its last segment.
function arrowhead(f) {
  const pts = f.geometry.coordinates;
  const end = pts[pts.length - 1];
  let i = pts.length - 2;
  while (i > 0 && pts[i][0] === end[0] && pts[i][1] === end[1]) i--;
  if (i < 0) return null;
  const dx = mercX(end[0]) - mercX(pts[i][0]);
  const dy = mercY(end[1]) - mercY(pts[i][1]);
  if (!dx && !dy) return null;
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: end },
    properties: { ...f.properties, kind: "arrowhead", rotate: (Math.atan2(dx, -dy) * 180) / Math.PI },
  };
}

// px = p + g·2^zoom, for the `_<key>p` / `_<key>g` pair.
const zsize = (key) => {
  const stops = [];
  for (let z = 0; z <= 24; z++) stops.push(z, ["+", ["get", `_${key}p`], ["*", ["get", `_${key}g`], 2 ** z]]);
  return ["interpolate", ["exponential", 2], ["zoom"], ...stops];
};

// The drawn sizes of a mark, as zsize() pairs.
function sized(f) {
  const p = f.properties;
  const ground = UNIT_METRES[p.unit];
  const k = ground ? ground / metresPerPx0(annotLat(f)) : 1;
  const pair = (key, v, add = 0) => (ground ? { [`_${key}p`]: add, [`_${key}g`]: v * k } : { [`_${key}p`]: v + add, [`_${key}g`]: 0 });
  return {
    ...p,
    ...pair("w", p.width),
    ...pair("t", p.textSize),
    ...pair("i", p.iconSize / ICON_BASE_PX),
    // Arrowhead: a third of the line width, at least 0.6× in px.
    ...pair("a", ground ? p.width / 3 : Math.max(0.6, p.width / 3)),
    // The selection outline: 1 px clear of the line on each side.
    ...pair("o", p.width, 2),
    // The selection ring round a point.
    ...(p.kind === "text" ? { _rp: 6, _rg: 0 } : pair("r", (0.6 * p.iconSize))),
  };
}

function sourceData() {
  const draft = annotDraft();
  const list = draft ? [...annotations(), { ...draft, properties: { ...draft.properties, aid: DRAFT_AID } }] : annotations();
  const heads = list.filter((f) => f.properties.kind === "arrow" && f.geometry.coordinates.length > 1).map(arrowhead);
  return {
    type: "FeatureCollection",
    features: [...list, ...heads.filter(Boolean)].map((f) => ({ ...f, properties: sized(f) })),
  };
}

const LAYOUT = (extra = {}) => ({ visibility: visible ? "visible" : "none", ...extra });

function addLayers() {
  if (!map.style?._loaded || map.getSource(SOURCE)) return;
  map.addSource(SOURCE, { type: "geojson", data: sourceData() });
  const kind = (k) => ["==", ["get", "kind"], k];
  const line = (id, dashed) => ({
    id,
    type: "line",
    source: SOURCE,
    filter: ["all", NOT_POINT, dashed ? ["get", "dashed"] : ["!", ["get", "dashed"]]],
    layout: LAYOUT({ "line-join": "round", "line-cap": dashed ? "butt" : "round" }),
    paint: {
      "line-color": ["get", "color"],
      "line-width": zsize("w"),
      ...(dashed ? { "line-dasharray": [2.5, 2] } : {}),
    },
  });
  const sel = ["==", ["get", "aid"], selectedId() ?? -2];
  const layers = [
    {
      id: ANNOT_FILL,
      type: "fill",
      source: SOURCE,
      filter: ["==", ["geometry-type"], "Polygon"],
      layout: LAYOUT(),
      paint: { "fill-color": ["get", "color"], "fill-opacity": ["get", "fillOpacity"] },
    },
    line(ANNOT_LINE, false),
    line(ANNOT_DASHED, true),
    {
      id: ANNOT_ARROW,
      type: "symbol",
      source: SOURCE,
      filter: kind("arrowhead"),
      layout: LAYOUT({
        "icon-image": ["concat", "annot-arrow:", ["get", "color"]],
        // The image's width at depth d below its tip is d (icons.js), so
        // pushing the tip 6 image px past the line's end hides the line's
        // (round) end inside the head.
        "icon-size": zsize("a"),
        "icon-rotate": ["get", "rotate"],
        "icon-rotation-alignment": "map",
        "icon-anchor": "top",
        "icon-offset": [0, -6],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      }),
    },
    {
      id: SEL_LINE,
      type: "line",
      source: SOURCE,
      filter: ["all", NOT_POINT, sel],
      layout: LAYOUT(),
      paint: {
        "line-color": SELECT_COLOR,
        "line-width": 1.5,
        "line-gap-width": zsize("o"),
        "line-dasharray": [3, 2],
      },
    },
    {
      id: ANNOT_MARKER,
      type: "symbol",
      source: SOURCE,
      filter: kind("marker"),
      layout: LAYOUT({
        "icon-image": ["concat", "annot-icon:", ["get", "icon"], ":", ["get", "color"]],
        "icon-size": zsize("i"),
        "icon-anchor": ["match", ["get", "icon"], "pin", "bottom", "center"],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "text-field": ["get", "label"],
        "text-font": FONT,
        "text-size": zsize("t"),
        "text-variable-anchor": ["top"],
        // Below the icon: a pin stands on its point; a badge is centred on it.
        "text-radial-offset": [
          "match", ["get", "icon"],
          "pin", 0.3,
          // (icon and text sizes share a unit, so their ratio holds at any zoom)
          ["+", 0.3, ["/", ["*", ["match", ["get", "icon"], "dot", 8, 15], ["get", "iconSize"]], ["*", ICON_BASE_PX, ["get", "textSize"]]]],
        ],
        "text-max-width": 14,
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      }),
      paint: { "text-color": "#111", "text-halo-color": "rgba(255,255,255,0.95)", "text-halo-width": 1.6 },
    },
    {
      id: ANNOT_TEXT,
      type: "symbol",
      source: SOURCE,
      filter: kind("text"),
      layout: LAYOUT({
        "text-field": ["get", "label"],
        "text-font": FONT,
        "text-size": zsize("t"),
        "text-max-width": 24,
        "text-allow-overlap": true,
        "text-ignore-placement": true,
        "icon-image": ["match", ["get", "box"], "none", "", ["concat", "annot-box:", ["get", "box"], ":", ["get", "color"]]],
        "icon-text-fit": "both",
        "icon-text-fit-padding": [4, 7, 4, 7],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      }),
      paint: {
        "text-color": ["match", ["get", "box"], "light", "#111", "dark", "#fff", ["get", "color"]],
        "text-halo-color": ["match", ["get", "box"], "none", "rgba(255,255,255,0.95)", "rgba(0,0,0,0)"],
        "text-halo-width": ["match", ["get", "box"], "none", 1.6, 0],
      },
    },
    {
      id: SEL_POINT,
      type: "circle",
      source: SOURCE,
      filter: ["all", ["==", ["geometry-type"], "Point"], ["!=", ["get", "kind"], "arrowhead"], sel],
      layout: LAYOUT(),
      paint: {
        "circle-radius": zsize("r"),
        "circle-color": "rgba(0,0,0,0)",
        "circle-stroke-color": SELECT_COLOR,
        "circle-stroke-width": 2,
      },
    },
  ];
  for (const l of layers) map.addLayer(l);
}

function syncData() {
  map.getSource(SOURCE)?.setData(sourceData());
}

function syncSelection() {
  if (!map.getLayer(SEL_LINE)) return;
  const sel = ["==", ["get", "aid"], selectedId() ?? -2];
  map.setFilter(SEL_LINE, ["all", NOT_POINT, sel]);
  map.setFilter(SEL_POINT, ["all", ["==", ["geometry-type"], "Point"], ["!=", ["get", "kind"], "arrowhead"], sel]);
}

export const annotVisible = () => visible;

export function setAnnotVisible(on) {
  visible = on;
  for (const id of ALL_LAYERS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  }
}

// The annotation id under a screen point (a few px of slack), or null.
export function annotAt(point, slack = 4) {
  if (!visible || !map.getLayer(ANNOT_FILL)) return null;
  const box = [
    [point.x - slack, point.y - slack],
    [point.x + slack, point.y + slack],
  ];
  const hit = map.queryRenderedFeatures(box, { layers: ANNOT_PICK_LAYERS });
  const aid = hit.map((f) => f.properties.aid).find((a) => a !== DRAFT_AID);
  return aid ?? null;
}

export function setupAnnotLayers() {
  addImageResolver((id) => {
    if (!id.startsWith("annot-") || map.hasImage(id)) return;
    const img = annotImage(id);
    if (img) map.addImage(id, img[0], img[1]);
  });
  map.on("style.load", addLayers);
  addLayers();
  onAnnotChange((what) => {
    if (what === "selection") syncSelection();
    else syncData();
    if (what === "data") syncSelection();
  });
}
