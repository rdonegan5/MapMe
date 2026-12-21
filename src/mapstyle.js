// Map styles, both built from OpenFreeMap's Liberty style (free, no key).
//
// "Detailed": Liberty repainted with a soft, friendly palette: warm-grey ground, green parks,
//   blue water, white streets, gentle yellow/orange main roads, edged buildings, fewer POIs.
// "Simple": a phone-navigation-style map (think Google/Apple Maps, Waze): only ground,
//   parks, water, roads and the main labels. No buildings, shops, rail, land use or relief.

export const LIBERTY_URL = 'https://tiles.openfreemap.org/styles/liberty';

// Dim, neutral warm-stone ground (easy on the eyes, not tinted, no bright white); colour only where it means something
// (green parks, blue water, warm main roads).
const PALETTE = {
  light: {
    background: '#dedad2', residential: '#d9d5cc', park: '#bcd9b2', wood: '#b3d3a8', grass: '#c5ddbb', sand: '#e2dbc3',
    water: '#98c4e0', waterLine: '#8dbbd9', building: '#d2cdc4', buildingEdge: '#c0bab0', building3d: '#d6d1c8',
    minor: '#eeebe5', minorCase: '#c8c2b8', major: '#f0e3bf', majorCase: '#d5bf8c', motorway: '#eecb94', motorwayCase: '#d4a96a',
    rail: '#bfb9b0', path: '#eeebe5', hospital: '#e6d0d2', school: '#e0dac6', cemetery: '#c9d8c0', pitch: '#c6dcbc', aeroway: '#d6d2ca',
    label: '#34312d', labelSoft: '#625d57', waterLabel: '#36698f', halo: '#eeebe5', earthMax: 0.92,
  },
  dark: {
    background: '#1b1d21', residential: '#1e2125', park: '#1f3326', wood: '#1d3024', grass: '#203427', sand: '#2c2a23',
    water: '#15304a', waterLine: '#1b3c5c', building: '#272a2f', buildingEdge: '#31353b', building3d: '#2a2d32',
    minor: '#363a40', minorCase: '#24272b', major: '#4a463a', majorCase: '#2f2d27', motorway: '#5c4d33', motorwayCase: '#3b3226',
    rail: '#3a3d42', path: '#2f3237', hospital: '#3a2a2e', school: '#2e2d27', cemetery: '#243127', pitch: '#223127', aeroway: '#24272b',
    label: '#dfe1e4', labelSoft: '#9ba0a7', waterLabel: '#7fb3d8', halo: '#1b1d21', earthMax: 0.35,
  },
};
export const PALETTES = PALETTE;

// ---------- shared painting ----------
const FILLS = {
  background: ['background-color', 'background'],
  landuse_residential: ['fill-color', 'residential'],
  park: ['fill-color', 'park'],
  park_outline: ['line-color', 'park'],
  landcover_wood: ['fill-color', 'wood'],
  landcover_grass: ['fill-color', 'grass'],
  landcover_sand: ['fill-color', 'sand'],
  landuse_hospital: ['fill-color', 'hospital'],
  landuse_school: ['fill-color', 'school'],
  landuse_cemetery: ['fill-color', 'cemetery'],
  landuse_pitch: ['fill-color', 'pitch'],
  landuse_track: ['fill-color', 'pitch'],
  aeroway_fill: ['fill-color', 'aeroway'],
  water: ['fill-color', 'water'],
  building: ['fill-color', 'building'],
};

function roadColor(id, p) {
  if (!/^(road|tunnel|bridge)_/.test(id)) return null;
  if (/rail/.test(id)) return p.rail;
  const casing = /_casing$/.test(id);
  if (/motorway/.test(id)) return casing ? p.motorwayCase : p.motorway;
  if (/trunk_primary|secondary_tertiary|_link/.test(id)) return casing ? p.majorCase : p.major;
  if (/path_pedestrian/.test(id)) return casing ? p.minorCase : p.path;
  if (/minor|street|service_track/.test(id)) return casing ? p.minorCase : p.minor;
  return null;
}

function paint(style, p) {
  for (const layer of style.layers || []) {
    const id = layer.id;
    layer.paint ||= {};
    layer.layout ||= {};
    if (FILLS[id]) {
      const [prop, key] = FILLS[id];
      layer.paint[prop] = p[key];
      if (id === 'building') layer.paint['fill-outline-color'] = p.buildingEdge;
      if (id === 'landcover_wood') layer.paint['fill-opacity'] = 0.85;
    } else if (id === 'building-3d') {
      layer.paint['fill-extrusion-color'] = p.building3d;
      layer.paint['fill-extrusion-opacity'] = 0.7;
    } else if (/^waterway/.test(id) && layer.type === 'line') {
      layer.paint['line-color'] = p.waterLine;
    } else if (layer.type === 'raster') {
      layer.paint['raster-brightness-max'] = p.earthMax;
      layer.paint['raster-saturation'] = -0.3;
    } else if (layer.type === 'line') {
      const c = roadColor(id, p);
      if (c) layer.paint['line-color'] = c;
    } else if (layer.type === 'symbol' && (layer.paint['text-color'] !== undefined || layer.layout['text-field'] !== undefined)) {
      layer.paint['text-color'] = /^water/.test(id) ? p.waterLabel : /^(poi|highway-name|airport)/.test(id) ? p.labelSoft : p.label;
      layer.paint['text-halo-color'] = p.halo;
      layer.paint['text-halo-width'] = 1.4;
    }
  }
  return style;
}

const hide = (layer) => {
  layer.layout ||= {};
  layer.layout.visibility = 'none';
};

// ---------- Detailed ----------
const DETAILED_HIDDEN = new Set(['poi_r20', 'poi_r7']);

/** Detailed map: Liberty with the soft neutral palette (modified in place and returned). */
export function detailedStyle(style, dark = false) {
  paint(style, dark ? PALETTE.dark : PALETTE.light);
  for (const layer of style.layers || []) if (DETAILED_HIDDEN.has(layer.id)) hide(layer);
  return style;
}

// ---------- Simple ----------
export const SIMPLE_STREETS_FROM_ZOOM = 14;
/** Layers the simple map keeps; everything else is hidden. */
export function keptInSimple(id) {
  if (['background', 'park', 'landcover_wood', 'landcover_grass', 'water', 'waterway_river', 'boundary_2'].includes(id)) return true;
  if (/^(road|bridge)_/.test(id)) return !/rail|path_pedestrian|service_track|one_way|pier|area_pattern|shield/.test(id);
  if (/^label_/.test(id)) return true;
  if (/^water_name/.test(id)) return true;
  if (id === 'highway-name-major') return true;
  return false;
}

/** Simple map: few layers, calm colours, parks and woods as one green (modified in place and returned). */
export function simpleStyle(style, dark = false) {
  const base = dark ? PALETTE.dark : PALETTE.light;
  const p = { ...base, wood: base.park, grass: base.park, major: base.minor, majorCase: base.minorCase };
  paint(style, p);
  for (const layer of style.layers || []) {
    if (!keptInSimple(layer.id)) hide(layer);
    if (layer.id === 'landcover_wood') layer.paint['fill-opacity'] = 1;
    // Side streets only appear once you zoom in to neighbourhood level, like phone navigation maps.
    if (/^(road|bridge)_(minor|street)/.test(layer.id)) layer.minzoom = Math.max(layer.minzoom || 0, SIMPLE_STREETS_FROM_ZOOM);
  }
  return style;
}
