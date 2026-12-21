import { test } from 'node:test';
import assert from 'node:assert/strict';
import { softenLiberty, osmRasterStyle, PALETTES } from '../src/mapstyle.js';

const sample = () => ({
  version: 8,
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#f8f4f0' } },
    { id: 'water', type: 'fill', paint: { 'fill-color': 'rgb(158,189,255)' } },
    { id: 'road_minor_casing', type: 'line', paint: { 'line-color': '#cfcdca' } },
    { id: 'road_minor', type: 'line', paint: { 'line-color': '#fff' } },
    { id: 'road_motorway', type: 'line', paint: { 'line-color': ['interpolate', ['linear'], ['zoom'], 5, 'red', 6, '#fc8'] } },
    { id: 'bridge_trunk_primary_casing', type: 'line', paint: { 'line-color': '#e9ac77' } },
    { id: 'road_major_rail', type: 'line', paint: { 'line-color': '#bbb' } },
    { id: 'building', type: 'fill', paint: { 'fill-color': 'hsl(35,8%,85%)' } },
    { id: 'poi_r20', type: 'symbol', layout: { 'text-field': '{name}' }, paint: { 'text-color': '#666' } },
    { id: 'label_city', type: 'symbol', layout: { 'text-field': '{name}' }, paint: { 'text-color': '#000' } },
    { id: 'boundary_2', type: 'line', paint: { 'line-color': 'hsl(248,1%,41%)' } },
  ],
});
const byId = (s) => Object.fromEntries(s.layers.map((l) => [l.id, l]));

test('light palette repaints ground, water, roads and buildings; hides minor POIs', () => {
  const p = PALETTES.light;
  const s = byId(softenLiberty(sample()));
  assert.equal(s.background.paint['background-color'], p.background);
  assert.equal(s.water.paint['fill-color'], p.water);
  assert.equal(s.road_minor.paint['line-color'], p.minor);
  assert.equal(s.road_minor_casing.paint['line-color'], p.minorCase);
  assert.equal(s.road_motorway.paint['line-color'], p.motorway);
  assert.equal(s.bridge_trunk_primary_casing.paint['line-color'], p.majorCase);
  assert.equal(s.road_major_rail.paint['line-color'], p.rail);
  assert.equal(s.building.paint['fill-outline-color'], p.buildingEdge);
  assert.equal(s.poi_r20.layout.visibility, 'none');
  assert.equal(s.label_city.paint['text-color'], p.label);
  assert.equal(s.label_city.paint['text-halo-color'], p.halo);
  assert.equal(s.boundary_2.paint['line-color'], 'hsl(248,1%,41%)'); // untouched
});

test('dark palette is used in dark mode', () => {
  const s = byId(softenLiberty(sample(), true));
  assert.equal(s.water.paint['fill-color'], PALETTES.dark.water);
  assert.equal(s.label_city.paint['text-color'], PALETTES.dark.label);
});

test('OSM raster style dims in dark mode', () => {
  assert.deepEqual(osmRasterStyle(false).layers[1].paint, {});
  assert.ok(osmRasterStyle(true).layers[1].paint['raster-brightness-max'] < 1);
  assert.match(osmRasterStyle().sources.osm.attribution, /OpenStreetMap/);
});
