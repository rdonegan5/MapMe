import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeState, decodeState } from '../src/share.js';
import { buildSchedule, parseClock, formatClock } from '../src/schedule.js';
import { formatDistance, pickByProximity, outliers, boundingBox } from '../src/geo.js';

test('outliers and bounding boxes', () => {
  const dc = [{ lat: 38.9, lon: -77.03 }, { lat: 38.88, lon: -77.0 }, { lat: 38.93, lon: -77.05 }];
  assert.deepEqual(outliers([...dc, { lat: 42.1, lon: -72.59 }]), [3]); // Springfield, MA among DC stops
  assert.deepEqual(outliers(dc), []);
  assert.deepEqual(outliers(dc.slice(0, 2)), []);
  const [w, s, e, n] = boundingBox(dc, 30000);
  assert.ok(w < -77.05 && e > -77.0 && s < 38.88 && n > 38.93);
  assert.ok(n - 38.93 > 0.26 && n - 38.93 < 0.28); // 30 km ≈ 0.27° of latitude
});

test('share link round-trips stops, coordinates, dwell and options', () => {
  const state = {
    stops: [
      { text: 'White House, Washington, DC', lat: 38.897676, lon: -77.03653, dwell: 30 },
      { text: 'Union Station', lat: null, lon: null, dwell: null },
      { text: 'A, B & C = "odd" #chars?', lat: 1.5, lon: -2.25, dwell: 0 },
    ],
    shape: 'loop',
    mode: 'foot',
    units: 'km',
    depart: '09:15',
    dwell: 10,
  };
  const back = decodeState('#' + encodeState(state));
  assert.deepEqual(back, state);
});

test('share link decoding ignores junk', () => {
  const s = decodeState('shape=nope&mode=plane&u=furlongs&t=25h&d=-3&s=999,5,x,Somewhere&s=&s=Plain text');
  assert.equal(s.shape, null);
  assert.equal(s.mode, null);
  assert.equal(s.units, null);
  assert.equal(s.depart, null);
  assert.equal(s.dwell, null);
  assert.deepEqual(s.stops, [
    { text: 'Somewhere', lat: null, lon: null, dwell: null },
    { text: 'Plain text', lat: null, lon: null, dwell: null },
  ]);
});

test('schedule adds travel and dwell, ignores dwell at the start, handles round trips', () => {
  const durations = [
    [0, 600, 900],
    [600, 0, 300],
    [900, 300, 0],
  ];
  const distances = durations.map((r) => r.map((x) => x * 10));
  const open = buildSchedule({ order: [0, 1, 2], durations, distances, dwell: [99, 10, 5] });
  assert.deepEqual(
    open.rows.map((r) => [r.arrive, r.leave]),
    [[0, 0], [600, 1200], [1500, 1800]],
  );
  assert.equal(open.travel, 900);
  assert.equal(open.dwell, 900);
  assert.equal(open.total, 1800);
  assert.equal(open.distance, 9000);

  const loop = buildSchedule({ order: [0, 1, 2], durations, distances, dwell: [0, 10, 5], roundTrip: true });
  const last = loop.rows.at(-1);
  assert.equal(last.back, true);
  assert.equal(last.stop, 0);
  assert.equal(last.arrive, 1800 + 900);
  assert.equal(loop.total, 2700);
});

test('clock parsing and formatting', () => {
  assert.equal(parseClock('09:30'), 570);
  assert.equal(parseClock('24:00'), null);
  assert.equal(formatClock(570, 12 * 60), '9:42 AM');
  assert.equal(formatClock(570, 3 * 3600), '12:30 PM');
  assert.equal(formatClock(0, 0), '12:00 AM');
  assert.equal(formatClock(23 * 60, 2 * 3600), '1:00 AM (+1 day)');
  assert.equal(formatClock(570, 0, { hour12: false }), '09:30');
});

test('distances in miles by default, km on request', () => {
  assert.equal(formatDistance(16093.44), '10.0 mi');
  assert.equal(formatDistance(30), '100 ft');
  assert.equal(formatDistance(12345, 'km'), '12.3 km');
  assert.equal(formatDistance(450, 'km'), '450 m');
});

test('ambiguous addresses resolve to the candidate nearest the rest of the trip', () => {
  const dc = { lat: 38.9, lon: -77.0 };
  const candidates = [
    [{ lat: 38.89, lon: -77.03 }],
    [{ lat: 38.95, lon: -77.08 }],
    [{ lat: 39.8, lon: -89.6 }, { lat: 38.85, lon: -77.05 }], // "Springfield": Illinois first, Virginia second
    [dc],
  ];
  assert.deepEqual(pickByProximity(candidates), [0, 0, 1, 0]);
  assert.deepEqual(pickByProximity(candidates, [null, null, 0, null]), [0, 0, 0, 0]);
  assert.deepEqual(pickByProximity([[dc, { lat: 0, lon: 0 }]]), [0]);
});
