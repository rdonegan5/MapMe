import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyStars, toggleStar, swipe, roles, solveOptions, shapeName, fromShape, keepExisting } from '../src/stars.js';

const T = ['A', 'B', 'C', 'D'];

test('no stars: any start and end', () => {
  const s = emptyStars();
  assert.deepEqual(solveOptions(s, T), {});
  assert.equal(shapeName(s), 'free');
});

test('one star is the start; a swipe makes it a round trip and back', () => {
  let s = toggleStar(emptyStars(), 'C');
  assert.deepEqual(solveOptions(s, T), { start: 2 });
  assert.equal(roles(s).get('C'), 'start');
  s = swipe(s, 'C');
  assert.deepEqual(solveOptions(s, T), { start: 2, roundTrip: true });
  assert.equal(roles(s).get('C'), 'loop');
  assert.equal(shapeName(s), 'loop');
  s = swipe(s, 'C');
  assert.equal(shapeName(s), 'start');
});

test('two stars: start and end; a swipe swaps them; a third star replaces the end', () => {
  let s = toggleStar(toggleStar(emptyStars(), 'B'), 'D');
  assert.deepEqual(solveOptions(s, T), { start: 1, end: 3 });
  assert.deepEqual([...roles(s)], [['B', 'start'], ['D', 'end']]);
  s = swipe(s, 'B');
  assert.deepEqual(solveOptions(s, T), { start: 3, end: 1 });
  s = toggleStar(s, 'A');
  assert.deepEqual(s.stars, ['D', 'A']);
  assert.deepEqual(swipe(s, 'C'), s); // unstarred: nothing happens
});

test('a round trip ends when a second star is added; unstarring the start promotes the end', () => {
  let s = swipe(toggleStar(emptyStars(), 'A'), 'A');
  s = toggleStar(s, 'B');
  assert.equal(shapeName(s), 'startEnd');
  s = toggleStar(s, 'A');
  assert.deepEqual(s, { stars: ['B'], loop: false });
  assert.deepEqual(toggleStar(s, 'B'), emptyStars());
});

test('share links and removed stops', () => {
  assert.deepEqual(fromShape('startEnd', T), { stars: ['A', 'D'], loop: false });
  assert.deepEqual(fromShape('loop', T), { stars: ['A'], loop: true });
  assert.deepEqual(fromShape('free', T), emptyStars());
  assert.deepEqual(keepExisting({ stars: ['A', 'Z'], loop: false }, T), { stars: ['A'], loop: false });
});
