import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solveRoute, pathCost, nearestNeighbour, improve } from '../src/solver.js';
import { googleMapsLinks, parseLatLon, straightLineMatrix } from '../src/geo.js';

// Deterministic pseudo-random numbers so tests are repeatable.
function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function euclidMatrix(pts) {
  return pts.map((a) => pts.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1])));
}

function randomPoints(n, rand) {
  return Array.from({ length: n }, () => [rand() * 100, rand() * 100]);
}

function permutations(arr) {
  if (arr.length <= 1) return [arr];
  return arr.flatMap((x, i) => permutations([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p]));
}

/** Exact optimum by trying every order that satisfies the constraints. */
function bruteForce(m, { start = null, end = null, roundTrip = false } = {}) {
  let best = Infinity;
  for (const p of permutations([...m.keys()])) {
    if (start !== null && p[0] !== start) continue;
    if (end !== null && !roundTrip && p[p.length - 1] !== end) continue;
    best = Math.min(best, pathCost(m, p, roundTrip));
  }
  return best;
}

const isPermutation = (order, n) => order.length === n && new Set(order).size === n && order.every((i) => i >= 0 && i < n);

test('points on a line are visited in line order', () => {
  const pts = [[0, 0], [5, 0], [1, 0], [4, 0], [2, 0], [3, 0]];
  const { order, cost } = solveRoute(euclidMatrix(pts), { start: 0 });
  assert.deepEqual(order, [0, 2, 4, 5, 3, 1]);
  assert.equal(cost, 5);
});

test('fixed start and end are respected', () => {
  const rand = rng(7);
  for (let t = 0; t < 20; t++) {
    const m = euclidMatrix(randomPoints(8, rand));
    const { order } = solveRoute(m, { start: 2, end: 5 });
    assert.ok(isPermutation(order, 8));
    assert.equal(order[0], 2);
    assert.equal(order[7], 5);
  }
});

test('round trip starts at the start and its cost includes the way back', () => {
  const pts = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const { order, cost } = solveRoute(euclidMatrix(pts), { start: 1, roundTrip: true });
  assert.equal(order[0], 1);
  assert.equal(cost, 40);
});

test('never worse than nearest-neighbour alone', () => {
  const rand = rng(42);
  for (let t = 0; t < 30; t++) {
    const m = euclidMatrix(randomPoints(15, rand));
    const nn = pathCost(m, nearestNeighbour(m, 0));
    assert.ok(solveRoute(m, { start: 0 }).cost <= nn + 1e-9);
  }
});

test('close to the brute-force optimum on small random cases', () => {
  const rand = rng(123);
  const shapes = [{ start: 0 }, { start: 0, end: 6 }, { start: 0, roundTrip: true }, {}];
  let exact = 0;
  let total = 0;
  for (let t = 0; t < 15; t++) {
    const m = euclidMatrix(randomPoints(7, rand));
    for (const opts of shapes) {
      const opt = bruteForce(m, opts);
      const got = solveRoute(m, opts).cost;
      assert.ok(got >= opt - 1e-9, 'cannot beat the optimum');
      assert.ok(got <= opt * 1.1 + 1e-9, `within 10% of optimum (${got} vs ${opt})`);
      total++;
      if (got <= opt + 1e-9) exact++;
    }
  }
  assert.ok(exact / total >= 0.8, `optimal in most cases (${exact}/${total})`);
});

test('handles asymmetric matrices (one-way streets)', () => {
  // Going "clockwise" is cheap, the other way is expensive.
  const n = 6;
  const m = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : (j - i + n) % n === 1 ? 1 : 10)));
  const { order, cost } = solveRoute(m, { start: 0, roundTrip: true });
  assert.deepEqual(order, [0, 1, 2, 3, 4, 5]);
  assert.equal(cost, 6);
});

test('tiny inputs', () => {
  assert.deepEqual(solveRoute([]).order, []);
  assert.deepEqual(solveRoute([[0]]).order, [0]);
  assert.deepEqual(solveRoute([[0, 3], [4, 0]], { start: 1 }).order, [1, 0]);
});

test('path cost handles empty, singleton, and round-trip paths', () => {
  assert.equal(pathCost([], []), 0);
  assert.equal(pathCost([[0]], [0], true), 0);
  const m = [[0, 2, 7], [5, 0, 3], [11, 13, 0]];
  assert.equal(pathCost(m, [0, 1, 2]), 5);
  assert.equal(pathCost(m, [0, 1, 2], true), 16);
});

test('nearest neighbour reserves a distinct fixed end, including with two stops', () => {
  const m = [[0, 8], [2, 0]];
  assert.deepEqual(nearestNeighbour(m, 0, 1), [0, 1]);
  assert.deepEqual(nearestNeighbour(m, 1, 0), [1, 0]);
  assert.deepEqual(nearestNeighbour(m, 1, 1), [1, 0]);
});

test('improve preserves fixed endpoints and does not mutate its input', () => {
  const m = [
    [0, 20, 2, 20],
    [20, 0, 20, 2],
    [2, 20, 0, 20],
    [20, 2, 20, 0],
  ];
  const path = [0, 1, 2, 3];
  const copy = path.slice();
  const improved = improve(m, path, { fixFirst: true, fixLast: true });
  assert.deepEqual(path, copy);
  assert.equal(improved[0], 0);
  assert.equal(improved.at(-1), 3);
  assert.ok(pathCost(m, improved) <= pathCost(m, path));
});

test('round trip ignores an end stop and start equal to end selects a round trip', () => {
  const m = [
    [0, 1, 9],
    [9, 0, 1],
    [1, 9, 0],
  ];
  const explicit = solveRoute(m, { start: 0, end: 2, roundTrip: true });
  assert.equal(explicit.order[0], 0);
  assert.ok(isPermutation(explicit.order, 3));
  assert.equal(explicit.cost, pathCost(m, explicit.order, true));

  const sameEndpoint = solveRoute(m, { start: 1, end: 1 });
  assert.equal(sameEndpoint.order[0], 1);
  assert.ok(isPermutation(sameEndpoint.order, 3));
  assert.equal(sameEndpoint.cost, pathCost(m, sameEndpoint.order, true));
});

test('Google Maps links split long routes and share end points', () => {
  const pts = Array.from({ length: 15 }, (_, i) => ({ lat: 50 + i / 100, lon: 8 }));
  const links = googleMapsLinks(pts);
  assert.equal(links.length, 2);
  const p1 = new URL(links[0]).searchParams;
  const p2 = new URL(links[1]).searchParams;
  assert.equal(p1.get('waypoints').split('|').length, 9);
  assert.equal(p1.get('destination'), p2.get('origin'));
  assert.equal(googleMapsLinks(pts.slice(0, 3), { roundTrip: true }).length, 1);
  assert.equal(new URL(googleMapsLinks(pts.slice(0, 3), { roundTrip: true })[0]).searchParams.get('destination'), '50,8');
});

test('lat/lon parsing and straight-line matrix', () => {
  assert.deepEqual(parseLatLon('51.5007, -0.1246'), { lat: 51.5007, lon: -0.1246 });
  assert.equal(parseLatLon('10 Downing Street'), null);
  assert.equal(parseLatLon('95, 10'), null);
  const { durations } = straightLineMatrix([{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }]);
  assert.equal(durations[0][0], 0);
  assert.ok(Math.abs(durations[0][1] - durations[1][0]) < 1e-6);
  assert.ok(durations[0][1] > 7000 && durations[0][1] < 12000); // ~111 km * 1.3 at 50 km/h ≈ 2.9 h
});
