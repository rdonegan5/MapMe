// Map styles, both built from OpenFreeMap's Liberty style (free, no key).
//
// "Detailed": Liberty repainted with a soft, friendly palette: sage ground, green parks,
//   blue water, white streets, gentle yellow/orange main roads, edged buildings, fewer POIs.
// "Simple": a phone-navigation-style map (think Google/Apple Maps, Waze): only ground,
//   parks, water, roads and the main labels. No buildings, shops, rail, land use or relief.

export const LIBERTY_URL = 'https://tiles.openfreemap.org/styles/liberty';

const SAGE = {
  light: {
    background: '#eaf0e8', residential: '#e5ece3', park: '#cde8c8', wood: '#c4e2bd', grass: '#d2eacb', sand: '#efebd6',
    water: '#a9d5ec', waterLine: '#9dcde8', building: '#dfe6dc', buildingEdge: '#cbd6c8', building3d: '#e2e9df',
    minor: '#ffffff', minorCase: '#d6ded3', major: '#fff4d2', majorCase: '#e5d3a6', motorway: '#ffdfa6', motorwayCase: '#e9bf7f',
    rail: '#c9d1c6', path: '#ffffff', hospital: '#f6e0e2', school: '#edefd6', cemetery: '#d5e6cd', pitch: '#d9ebd0', aeroway: '#e3e9e1',
    label: '#3a4741', labelSoft: '#66746c', waterLabel: '#467aa0', halo: '#ffffff', earthMax: 1,
  },
  dark: {
    background: '#18201c', residential: '#1b241f', park: '#1f3527', wood: '#1e3226', grass: '#213729', sand: '#2b2a22',
    water: '#163246', waterLine: '#1c3d57', building: '#252f2a', buildingEdge: '#303b35', building3d: '#27312c',
    minor: '#313c36', minorCase: '#222b26', major: '#46473a', majorCase: '#2d2e27', motorway: '#5a4c31', motorwayCase: '#3a3125',
    rail: '#36413b', path: '#2c3631', hospital: '#38292c', school: '#2c2f26', cemetery: '#233229', pitch: '#223328', aeroway: '#222b26',
    label: '#d5dfd9', labelSoft: '#97a69d', waterLabel: '#7fb3d8', halo: '#18201c', earthMax: 0.35,
  },
};
export const PALETTES = SAGE;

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

/** Detailed map: Liberty with the soft sage palette (modified in place and returned). */
export function detailedStyle(style, dark = false) {
  paint(style, dark ? SAGE.dark : SAGE.light);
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
  const base = dark ? SAGE.dark : SAGE.light;
  const p = { ...base, wood: base.park, grass: base.park, major: '#ffffff', majorCase: dark ? base.minorCase : '#d3dbd0' };
  if (dark) p.major = base.minor;
  paint(style, p);
  for (const layer of style.layers || []) {
    if (!keptInSimple(layer.id)) hide(layer);
    if (layer.id === 'landcover_wood') layer.paint['fill-opacity'] = 1;
    // Side streets only appear once you zoom in to neighbourhood level, like phone navigation maps.
    if (/^(road|bridge)_(minor|street)/.test(layer.id)) layer.minzoom = Math.max(layer.minzoom || 0, SIMPLE_STREETS_FROM_ZOOM);
  }
  return style;
}
