// Network calls to free OpenStreetMap services, used directly from the browser.
// Nominatim usage policy: at most 1 request per second, cache results, show attribution.
//   https://operations.osmfoundation.org/policies/nominatim/
// OSRM demo server: fair use only, driving profile, no guarantees.
//   https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server

import { haversine, straightLineEstimate } from './geo.js';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const OSRM = 'https://router.project-osrm.org';
const NOMINATIM_GAP_MS = 1100; // a little over 1 s between requests
const CACHE_PREFIX = 'mapme:geo:v1:';

let lastNominatim = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cacheGet(key) {
  try {
    const v = localStorage.getItem(CACHE_PREFIX + key);
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}
function cacheSet(key, value) {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage full or disabled: ignore */
  }
}

/** Address → {lat, lon, label} or null when nothing is found. Cached; rate-limited. */
export async function geocode(query) {
  const key = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const cached = cacheGet(key);
  if (cached) return cached;

  const wait = lastNominatim + NOMINATIM_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastNominatim = Date.now();

  const url = `${NOMINATIM}?${new URLSearchParams({ q: query, format: 'jsonv2', limit: '1' })}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Nominatim returned ${res.status}`);
  const [hit] = await res.json();
  if (!hit) return null;
  const result = { lat: Number(hit.lat), lon: Number(hit.lon), label: hit.display_name };
  cacheSet(key, result);
  return result;
}

const coordPath = (points) => points.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');

/**
 * Driving duration (s) and distance (m) matrices from the OSRM table service.
 * Unreachable pairs (null) are filled with straight-line estimates.
 * @returns {{durations:number[][], distances:number[][], source:'osrm', patched:number}}
 */
export async function osrmTable(points) {
  const url = `${OSRM}/table/v1/driving/${coordPath(points)}?annotations=duration,distance`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`OSRM table returned ${res.status}`);
  const data = await res.json();
  if (data.code !== 'Ok') throw new Error(`OSRM table: ${data.message || data.code}`);
  let patched = 0;
  const fill = (matrix, field) =>
    matrix.map((row, i) =>
      row.map((v, j) => {
        if (v !== null && v !== undefined) return v;
        patched++;
        return i === j ? 0 : straightLineEstimate(points[i], points[j])[field];
      }),
    );
  return {
    durations: fill(data.durations, 'duration'),
    distances: data.distances ? fill(data.distances, 'distance') : points.map((a) => points.map((b) => haversine(a, b))),
    source: 'osrm',
    patched,
  };
}

/** Road geometry for the ordered stops as [[lat, lon], ...], or null if OSRM can't route it. */
export async function osrmRouteLine(points) {
  try {
    const url = `${OSRM}/route/v1/driving/${coordPath(points)}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    if (data.code !== 'Ok' || !data.routes?.length) return null;
    return data.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]);
  } catch {
    return null;
  }
}
