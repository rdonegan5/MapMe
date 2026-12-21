// Map styles. "Simple" is OpenFreeMap's Liberty style (free, no key) repainted with a soft,
// friendly palette: warm ground, green parks, blue water, white streets, gentle yellow/orange
// main roads, buildings with a visible edge, and fewer points of interest.
// "Detailed" is the standard OpenStreetMap raster map.

export const LIBERTY_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

export const PALETTES = {
  light: {
    background: '#f5f2ec', residential: '#f0ece5', park: '#d3ebc6', wood: '#c9e4b9', grass: '#d6ecc6', sand: '#f5ecd2',
    water: '#aad3ee', waterLine: '#9fcbe9', building: '#e8e1d7', buildingEdge: '#d6ccbe', building3d: '#ebe4da',
    minor: '#ffffff', minorCase: '#e2dbd1', major: '#fff1cf', majorCase: '#ead3a2', motorway: '#ffd9a3', motorwayCase: '#ecb87f',
    rail: '#d3cdc4', path: '#ffffff', hospital: '#f8e0e4', school: '#f1eed6', cemetery: '#dbe8cd', pitch: '#dfecd1', aeroway: '#ebe7e0',
    label: '#3d4850', labelSoft: '#6b767e', waterLabel: '#4a79a0', halo: '#ffffff', earthMax: 1,
  },
  dark: {
    background: '#1d2327', residential: '#20272b', park: '#22382b', wood: '#21352a', grass: '#243a2c', sand: '#2e2c24',
    water: '#1b3447', waterLine: '#21405a', building: '#293136', buildingEdge: '#343d43', building3d: '#2b3338',
    minor: '#343d43', minorCase: '#262d32', major: '#4a4a3e', majorCase: '#30312a', motorway: '#5e4c33', motorwayCase: '#3c3226',
    rail: '#3a4247', path: '#2f383e', hospital: '#3a2a2e', school: '#2f3128', cemetery: '#26332a', pitch: '#25352a', aeroway: '#262d31',
    label: '#d3dade', labelSoft: '#98a4ab', waterLabel: '#7fb0d6', halo: '#1d2327', earthMax: 0.35,
  },
};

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
// Points of interest shown only in Detailed; Simple keeps the most important ones and transit.
const HIDDEN = new Set(['poi_r20', 'poi_r7']);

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

/** Repaint a Liberty style object (modified in place and returned). */
export function softenLiberty(style, dark = false) {
  const p = dark ? PALETTES.dark : PALETTES.light;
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
    } else if (layer.type === 'symbol') {
      if (HIDDEN.has(id)) layer.layout.visibility = 'none';
      if (layer.paint['text-color'] !== undefined || layer.layout['text-field'] !== undefined) {
        layer.paint['text-color'] = /^water/.test(id) ? p.waterLabel : /^(poi|highway-name|airport)/.test(id) ? p.labelSoft : p.label;
        layer.paint['text-halo-color'] = p.halo;
        layer.paint['text-halo-width'] = 1.4;
      }
    }
  }
  return style;
}

/** The standard OSM raster map as a MapLibre style (dimmed, not inverted, in dark mode). */
export function osmRasterStyle(dark = false) {
  return {
    version: 8,
    sources: {
      osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: OSM_ATTR },
    },
    layers: [
      { id: 'osm-bg', type: 'background', paint: { 'background-color': dark ? '#1d2327' : '#f2efe9' } },
      { id: 'osm', type: 'raster', source: 'osm', paint: dark ? { 'raster-brightness-max': 0.78, 'raster-saturation': -0.2, 'raster-contrast': -0.05 } : {} },
    ],
  };
}
