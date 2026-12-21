import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseShared, parsePlaceUrl } from '../src/sharein.js';

test('Google Maps app share: name, address and a short link → the address', () => {
  const r = parseShared({ title: "Joe's Pizza", text: "Joe's Pizza\n7 Carmine St, New York, NY 10014\nhttps://maps.app.goo.gl/AbC123" });
  assert.deepEqual(r, { text: '7 Carmine St, New York, NY 10014' });
});

test('Google Maps short link with only a title → the place name', () => {
  assert.deepEqual(parseShared({ title: 'Lincoln Memorial', url: 'https://maps.app.goo.gl/xyz' }), { text: 'Lincoln Memorial' });
});

test('Google Maps full links carry the exact pin and name', () => {
  const r = parseShared({ url: 'https://www.google.com/maps/place/Lincoln+Memorial/@38.8892686,-77.0501723,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d38.8892686!4d-77.0501723' });
  assert.deepEqual(r, { text: 'Lincoln Memorial', lat: 38.8892686, lon: -77.0501723 });
  assert.deepEqual(parsePlaceUrl('https://maps.google.com/?q=38.8977,-77.0365'), { lat: 38.8977, lon: -77.0365 });
  assert.equal(parsePlaceUrl('https://www.google.com/maps/search/?api=1&query=Union+Station+Washington').name, 'Union Station Washington');
  assert.equal(parsePlaceUrl('https://www.google.com/maps/dir/?api=1&destination=National+Zoo').name, 'National Zoo');
});

test('Apple Maps, geo: and OpenStreetMap links', () => {
  assert.deepEqual(parseShared({ url: 'https://maps.apple.com/?ll=38.8977,-77.0365&q=The%20White%20House' }), { text: 'The White House', lat: 38.8977, lon: -77.0365 });
  assert.deepEqual(parseShared({ text: 'geo:38.8899,-77.0091?q=38.8899,-77.0091(US%20Capitol)' }), { text: 'US Capitol', lat: 38.8899, lon: -77.0091 });
  assert.deepEqual(parseShared({ text: 'geo:0,0?q=1600+Pennsylvania+Ave,+Washington' }), { text: '1600 Pennsylvania Ave, Washington' });
  assert.deepEqual(parseShared({ url: 'https://www.openstreetmap.org/?mlat=48.8584&mlon=2.2945#map=17/48.8584/2.2945' }), { text: '48.8584, 2.2945', lat: 48.8584, lon: 2.2945 });
});

test('plain text with an address, and bare coordinates', () => {
  assert.deepEqual(parseShared({ text: 'Meet me at 221B Baker St, London NW1 6XE' }), { text: 'Meet me at 221B Baker St, London NW1 6XE' });
  assert.deepEqual(parseShared({ text: '40.6892, -74.0445' }), { text: '40.6892, -74.0445', lat: 40.6892, lon: -74.0445 });
});

test('a video link with no place in it gives nothing', () => {
  assert.equal(parseShared({ text: 'Check out this video! #food https://vm.tiktok.com/ZM123/' }), null);
  assert.equal(parseShared({ title: 'Funny cat', url: 'https://www.tiktok.com/@someone/video/123' }), null);
  assert.equal(parseShared({}), null);
});

test('a video caption that names an address still works', () => {
  assert.deepEqual(parseShared({ text: 'Best tacos 🌮 1234 Main St, Austin, TX https://vm.tiktok.com/ZM9/' }), { text: 'Best tacos 🌮 1234 Main St, Austin, TX' });
});
