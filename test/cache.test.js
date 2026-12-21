import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCache, canonicalOrder, hashKey } from '../src/cache.js';

function fakeStorage() {
  const data = new Map();
  return {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    data,
  };
}

test('cache returns fresh entries, survives a reload, expires after the TTL', () => {
  let t = 1000;
  const storage = fakeStorage();
  const c1 = makeCache({ storage, ttlMs: 500, now: () => t });
  c1.set('car|a;b', { x: 1 });
  assert.deepEqual(c1.get('car|a;b'), { x: 1 });
  assert.equal(c1.get('car|a;c'), null);

  const c2 = makeCache({ storage, ttlMs: 500, now: () => t }); // a new page load
  assert.deepEqual(c2.get('car|a;b'), { x: 1 });
  t += 501;
  assert.equal(c2.get('car|a;b'), null);
});

test('cache keeps at most `max` entries, newest first', () => {
  let t = 0;
  const storage = fakeStorage();
  const c = makeCache({ storage, max: 3, now: () => ++t });
  for (const k of ['a', 'b', 'c', 'd', 'e']) c.set(k, k);
  assert.equal(storage.length, 3);
  const fresh = makeCache({ storage, max: 3, now: () => t });
  assert.equal(fresh.get('a'), null);
  assert.equal(fresh.get('e'), 'e');
});

test('hash keys are short and differ for different input', () => {
  assert.notEqual(hashKey('car|1,2;3,4'), hashKey('car|3,4;1,2'));
  assert.ok(hashKey('x'.repeat(5000)).length < 16);
});

test('matrices round-trip through canonical order, whatever order the stops are listed in', () => {
  const a = { lat: 1, lon: 1 };
  const b = { lat: 2, lon: 2 };
  const c = { lat: 3, lon: 3 };
  // Asymmetric matrix for order [c, a, b].
  const m = [
    [0, 31, 32],
    [13, 0, 12],
    [23, 21, 0],
  ];
  const first = canonicalOrder([c, a, b]);
  const stored = first.toCanonical(m);
  const again = canonicalOrder([b, c, a]); // same stops, new order
  assert.equal(first.key, again.key);
  const back = again.fromCanonical(stored);
  // back is for order [b, c, a]
  assert.deepEqual(back, [
    [0, 23, 21],
    [32, 0, 31],
    [12, 13, 0],
  ]);
});
