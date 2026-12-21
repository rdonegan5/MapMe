// Network calls, made directly from the visitor's browser.
//
// Free services (no key), each limited to 1 request per second by this page:
//   Geocoding: Nominatim, https://operations.osmfoundation.org/policies/nominatim/
//   Driving:   OSRM demo server, https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server
//   Walking / cycling: FOSSGIS OSRM servers, https://routing.openstreetmap.de/about.html
// Optional: a visitor's own OpenRouteService key (stored only in their browser)
//   replaces the free routing servers for all three modes.

import { haversine, straightLineEstimate, straightLineMatrix, MODE_SPEED_KMH } from './geo.js?v=202612210855';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const OSRM_BASE = {
  car: 'https://router.project-osrm.org',
  bike: 'https://routing.openstreetmap.de/routed-bike',
  foot: 'https://routing.openstreetmap.de/routed-foot',
};
// api.openrouteservice.org was retired on 2026-11-24 (it now answers 410 Gone).
const ORS = 'https://api.heigit.org/openrouteservice/v2';
const ORS_PROFILE = { car: 'driving-car', bike: 'cycling-regular', foot: 'foot-walking' };
const GAP_MS = 1100; // a little over 1 s between requests to the same service
const CACHE_PREFIX = 'mapme:geo:v2:';
const MAX_CANDIDATES = 5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One queue per host, so requests to the same service are at least GAP_MS apart.
const lastCall = new Map();
async function politeFetch(url, init) {
  const host = new URL(url).host;
  const prev = lastCall.get(host) || Promise.resolve(0);
  const turn = prev.then(async (t) => {
    const wait = t + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    return Date.now();
  });
  lastCall.set(host, turn.catch(() => Date.now()));
  await turn;
  return fetch(url, init);
}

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

/**
 * Address → up to 5 candidates [{lat, lon, label}], best first ([] when nothing is found).
 * `viewbox` ([west, south, east, north]) restricts the search to that area.
 * Cached in localStorage; at most one Nominatim request per second.
 */
export async function geocode(query, { viewbox = null, onWait = null } = {}) {
  const box = viewbox ? viewbox.map((v) => v.toFixed(2)).join(',') : '';
  const key = query.trim().toLowerCase().replace(/\s+/g, ' ') + (box ? `|${box}` : '');
  const cached = cacheGet(key);
  if (cached) return cached;
  onWait?.(); // only when we actually go to the network
  const params = new URLSearchParams({ q: query, format: 'jsonv2', limit: String(MAX_CANDIDATES) });
  if (box) {
    params.set('viewbox', box);
    params.set('bounded', '1');
  }
  const url = `${NOMINATIM}?${params}`;
  const res = await politeFetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Nominatim returned ${res.status}`);
  const hits = await res.json();
  const result = hits.map((h) => ({ lat: Number(h.lat), lon: Number(h.lon), label: h.display_name }));
  if (result.length || box) cacheSet(key, result); // area searches are cached even when empty
  return result;
}

const coordPath = (points) => points.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');

function fillGaps(points, durations, distances, mode) {
  let patched = 0;
  const speed = MODE_SPEED_KMH[mode];
  const fill = (matrix, field) =>
    matrix.map((row, i) =>
      row.map((v, j) => {
        if (v !== null && v !== undefined) return v;
        patched++;
        return i === j ? 0 : straightLineEstimate(points[i], points[j], speed)[field];
      }),
    );
  return {
    durations: fill(durations, 'duration'),
    distances: distances ? fill(distances, 'distance') : points.map((a) => points.map((b) => haversine(a, b))),
    patched,
  };
}

async function osrmTable(points, mode) {
  const url = `${OSRM_BASE[mode]}/table/v1/driving/${coordPath(points)}?annotations=duration,distance`;
  const res = await politeFetch(url);
  if (!res.ok) throw new Error(`routing server returned ${res.status}`);
  const data = await res.json();
  if (data.code !== 'Ok') throw new Error(`routing server: ${data.message || data.code}`);
  return fillGaps(points, data.durations, data.distances, mode);
}

async function osrmLine(points, mode) {
  const url = `${OSRM_BASE[mode]}/route/v1/driving/${coordPath(points)}?overview=full&geometries=geojson`;
  const res = await politeFetch(url);
  if (!res.ok) return null;
  const data = await res.json();
  if (data.code !== 'Ok' || !data.routes?.length) return null;
  return data.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]);
}

async function orsPost(path, key, body) {
  const res = await fetch(`${ORS}${path}`, {
    method: 'POST',
    headers: { Authorization: key, 'Content-Type': 'application/json', Accept: 'application/json, application/geo+json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error('your key was not accepted; check it in Settings');
    if (res.status === 429) throw new Error("your key's daily limit is used up");
    let msg = `error ${res.status}`;
    try {
      const j = await res.json();
      msg = j.error?.message || (typeof j.error === 'string' ? j.error : msg);
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  return res.json();
}

async function orsTable(points, mode, key) {
  const data = await orsPost(`/matrix/${ORS_PROFILE[mode]}`, key, {
    locations: points.map((p) => [p.lon, p.lat]),
    metrics: ['duration', 'distance'],
    units: 'm',
  });
  return fillGaps(points, data.durations, data.distances, mode);
}

async function orsLine(points, mode, key) {
  const data = await orsPost(`/directions/${ORS_PROFILE[mode]}/geojson`, key, { coordinates: points.map((p) => [p.lon, p.lat]) });
  return data.features?.[0]?.geometry?.coordinates?.map(([lon, lat]) => [lat, lon]) ?? null;
}

/** Human-readable name of the free service used for a mode. */
export function providerName(mode) {
  return mode === 'car' ? 'OSRM demo server' : 'FOSSGIS routing server';
}

/**
 * Travel-time (s) and distance (m) matrices for `mode` ('car' | 'bike' | 'foot').
 * Order of attempts: OpenRouteService (only with a key) → free OSRM server → straight-line estimates.
 * @returns {{durations:number[][], distances:number[][], source:'road'|'straight', provider:string,
 *            patched:number, error?:string, orsError?:string}}
 */
export async function travelMatrix(points, mode, orsKey) {
  let orsError;
  if (orsKey) {
    try {
      return { ...(await orsTable(points, mode, orsKey)), source: 'road', provider: 'OpenRouteService' };
    } catch (err) {
      console.warn('OpenRouteService failed, trying the free server', err);
      orsError = err.message;
    }
  }
  try {
    return { ...(await osrmTable(points, mode)), source: 'road', provider: providerName(mode), orsError };
  } catch (err) {
    console.warn('Routing failed, using straight lines', err);
    return { ...straightLineMatrix(points, MODE_SPEED_KMH[mode]), source: 'straight', provider: 'estimate', patched: 0, error: err.message, orsError };
  }
}

/** Road geometry through the ordered stops as [[lat, lon], ...], or null. Same fall-back order. */
export async function routeLine(points, mode, orsKey) {
  if (orsKey) {
    try {
      const line = await orsLine(points, mode, orsKey);
      if (line) return line;
    } catch (err) {
      console.warn('OpenRouteService route failed, trying the free server', err);
    }
  }
  try {
    return await osrmLine(points, mode);
  } catch (err) {
    console.warn('Route geometry failed', err);
    return null;
  }
}

// ---------- Place search as you type (Photon by komoot: free, made for autocomplete) ----------
const PHOTON = 'https://photon.komoot.io/api/';
const searchMemo = new Map();

/** One line for a Photon result: "Joe's Pizza", "7 Carmine Street, New York, NY". */
export function describePlace(props) {
  const street = [props.housenumber, props.street].filter(Boolean).join(' ');
  const town = props.city || props.town || props.village || props.district || props.county || '';
  const title = props.name || street || town || props.state || props.country || '';
  const parts = [props.name && street ? street : '', town !== title ? town : '', props.state !== title ? props.state : '', props.countrycode && props.countrycode !== 'US' ? props.country : ''];
  return { title, detail: parts.filter(Boolean).join(', ') };
}

/**
 * Up to 6 places matching `q`, nearest to `near` first. Resolves to [] when cancelled or offline.
 * @returns {Promise<{title, detail, lat, lon}[]>}
 */
export async function searchPlaces(q, { near = null, signal } = {}) {
  const p = new URLSearchParams({ q, limit: '6' });
  if (near) {
    p.set('lat', near.lat.toFixed(4));
    p.set('lon', near.lon.toFixed(4));
  }
  const lang = (navigator.language || 'en').slice(0, 2);
  if (['en', 'de', 'fr', 'it'].includes(lang)) p.set('lang', lang);
  const url = `${PHOTON}?${p}`;
  if (searchMemo.has(url)) return searchMemo.get(url);
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    const out = (data.features || []).map((f) => ({ ...describePlace(f.properties || {}), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }));
    if (searchMemo.size > 200) searchMemo.clear();
    searchMemo.set(url, out);
    return out;
  } catch {
    return [];
  }
}

/** A TikTok video's caption (TikTok's public oEmbed), or null. */
export async function tiktokCaption(url) {
  try {
    const res = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data.title === 'string' ? data.title : null;
  } catch {
    return null;
  }
}
