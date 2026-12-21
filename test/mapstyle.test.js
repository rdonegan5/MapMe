import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detailedStyle, simpleStyle, keptInSimple, PALETTES } from '../src/mapstyle.js';

const sample = () => ({
  version: 8,
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#f8f4f0' } },
    { id: 'natural_earth', type: 'raster', paint: {} },
    { id: 'park', type: 'fill', paint: { 'fill-color': '#d8e8c8' } },
    { id: 'landcover_wood', type: 'fill', paint: { 'fill-color': 'green' } },
    { id: 'landuse_residential', type: 'fill', paint: { 'fill-color': 'grey' } },
    { id: 'water', type: 'fill', paint: { 'fill-color': 'rgb(158,189,255)' } },
    { id: 'road_minor_casing', type: 'line', paint: { 'line-color': '#cfcdca' } },
    { id: 'road_minor', type: 'line', paint: { 'line-color': '#fff' } },
    { id: 'road_path_pedestrian', type: 'line', paint: { 'line-color': '#fff' } },
    { id: 'road_secondary_tertiary', type: 'line', paint: { 'line-color': '#fea' } },
    { id: 'road_motorway', type: 'line', paint: { 'line-color': ['interpolate', ['linear'], ['zoom'], 5, 'red', 6, '#fc8'] } },
    { id: 'road_major_rail', type: 'line', paint: { 'line-color': '#bbb' } },
    { id: 'tunnel_motorway', type: 'line', paint: { 'line-color': '#ffdaa6' } },
    { id: 'building', type: 'fill', paint: { 'fill-color': 'hsl(35,8%,85%)' } },
    { id: 'building-3d', type: 'fill-extrusion', paint: {} },
    { id: 'poi_r20', type: 'symbol', layout: { 'text-field': '{name}' }, paint: { 'text-color': '#666' } },
    { id: 'poi_r1', type: 'symbol', layout: { 'text-field': '{name}' }, paint: { 'text-color': '#666' } },
    { id: 'highway-name-minor', type: 'symbol', layout: { 'text-field': '{name}' }, paint: {} },
    { id: 'highway-name-major', type: 'symbol', layout: { 'text-field': '{name}' }, paint: {} },
    { id: 'label_city', type: 'symbol', layout: { 'text-field': '{name}' }, paint: { 'text-color': '#000' } },
  ],
});
const byId = (s) => Object.fromEntries(s.layers.map((l) => [l.id, l]));
const visible = (l) => l.layout?.visibility !== 'none';

test('detailed: neutral palette on ground, water, roads, buildings; minor POIs hidden', () => {
  const p = PALETTES.light;
  const s = byId(detailedStyle(sample()));
  assert.equal(s.background.paint['background-color'], p.background);
  assert.equal(s.water.paint['fill-color'], p.water);
  assert.equal(s.road_minor.paint['line-color'], p.minor);
  assert.equal(s.road_minor_casing.paint['line-color'], p.minorCase);
  assert.equal(s.road_motorway.paint['line-color'], p.motorway);
  assert.equal(s.road_major_rail.paint['line-color'], p.rail);
  assert.equal(s.building.paint['fill-outline-color'], p.buildingEdge);
  assert.ok(visible(s.building) && visible(s['building-3d']) && visible(s.poi_r1));
  assert.ok(!visible(s.poi_r20));
  assert.equal(s.label_city.paint['text-halo-color'], p.halo);
});

test('simple: only ground, parks, water, roads and main labels stay visible', () => {
  const s = byId(simpleStyle(sample()));
  const shown = Object.values(s).filter(visible).map((l) => l.id).sort();
  assert.deepEqual(shown, [
    'background', 'highway-name-major', 'label_city', 'landcover_wood', 'park', 'road_minor', 'road_minor_casing',
    'road_motorway', 'road_secondary_tertiary', 'water',
  ]);
  assert.equal(s.landcover_wood.paint['fill-color'], s.park.paint['fill-color']); // one green
  assert.equal(s.road_secondary_tertiary.paint['line-color'], PALETTES.light.minor); // plain streets, only highways tinted
});

test('dark palettes are used in dark mode', () => {
  assert.equal(byId(detailedStyle(sample(), true)).water.paint['fill-color'], PALETTES.dark.water);
  assert.equal(byId(simpleStyle(sample(), true)).background.paint['background-color'], PALETTES.dark.background);
});

test('simple keeps bridges but drops tunnels, rail and paths', () => {
  assert.ok(keptInSimple('bridge_motorway'));
  assert.ok(!keptInSimple('tunnel_motorway'));
  assert.ok(!keptInSimple('bridge_major_rail'));
  assert.ok(!keptInSimple('road_service_track'));
  assert.ok(!keptInSimple('road_shield_us'));
});

test('simple hides side streets until zoom 14', () => {
  const s = byId(simpleStyle(sample()));
  assert.equal(s.road_minor.minzoom, 14);
  assert.equal(s.road_minor_casing.minzoom, 14);
  assert.equal(s.road_secondary_tertiary.minzoom, undefined);
});
