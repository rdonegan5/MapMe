// Pure geographic helpers (no network): parsing, straight-line estimates, Google Maps links.

const EARTH_RADIUS_M = 6371008.8;

/** Great-circle distance in metres between {lat, lon} points. */
export function haversine(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Roads are rarely straight: scale crow-flies distance by a typical detour factor.
export const DETOUR_FACTOR = 1.3;
export const FALLBACK_SPEED_KMH = 50;

/** Estimated road distance (m) and driving time (s) between two points. */
export function straightLineEstimate(a, b, speedKmh = FALLBACK_SPEED_KMH) {
  const distance = haversine(a, b) * DETOUR_FACTOR;
  return { distance, duration: distance / (speedKmh / 3.6) };
}

/** Full duration/distance matrices from straight-line estimates. */
export function straightLineMatrix(points, speedKmh = FALLBACK_SPEED_KMH) {
  const durations = points.map(() => []);
  const distances = points.map(() => []);
  points.forEach((a, i) =>
    points.forEach((b, j) => {
      const e = i === j ? { distance: 0, duration: 0 } : straightLineEstimate(a, b, speedKmh);
      durations[i][j] = e.duration;
      distances[i][j] = e.distance;
    }),
  );
  return { durations, distances };
}

/** "51.5, -0.12" → {lat, lon}; anything else → null. */
export function parseLatLon(text) {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

/**
 * Google Maps directions links for an ordered list of points.
 * Google allows at most 9 waypoints between origin and destination in a URL,
 * so longer routes are split into consecutive legs that share their end points.
 */
export function googleMapsLinks(points, { roundTrip = false, maxWaypoints = 9, travelmode = 'driving' } = {}) {
  const seq = roundTrip && points.length > 1 ? [...points, points[0]] : points.slice();
  if (seq.length < 2) return [];
  const fmt = (p) => `${+p.lat.toFixed(6)},${+p.lon.toFixed(6)}`;
  const chunk = maxWaypoints + 2;
  const links = [];
  for (let s = 0; s < seq.length - 1; s += chunk - 1) {
    const part = seq.slice(s, s + chunk);
    const params = new URLSearchParams({
      api: '1',
      origin: fmt(part[0]),
      destination: fmt(part[part.length - 1]),
      travelmode,
    });
    const mid = part.slice(1, -1);
    if (mid.length) params.set('waypoints', mid.map(fmt).join('|'));
    links.push(`https://www.google.com/maps/dir/?${params}`);
  }
  return links;
}

/** 3725 → "1 h 2 min". */
export function formatDuration(seconds) {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const r = mins % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

const METRES_PER_MILE = 1609.344;

/** 12345 → "7.7 mi" (units 'mi', the default) or "12.3 km" (units 'km'). */
export function formatDistance(metres, units = 'mi') {
  if (units === 'km') return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
  const miles = metres / METRES_PER_MILE;
  if (miles < 0.1) return `${Math.round((metres * 3.28084) / 10) * 10} ft`;
  return `${miles.toFixed(1)} mi`;
}

const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const centreOf = (pts) => ({ lat: median(pts.map((p) => p.lat)), lon: median(pts.map((p) => p.lon)) });

/** Indices of points more than `limitM` metres from the median of the other points (needs at least 3 points). */
export function outliers(points, limitM = 150000) {
  if (points.length < 3) return [];
  return points.flatMap((p, i) => (haversine(p, centreOf(points.filter((_, j) => j !== i))) > limitM ? [i] : []));
}

/** Box around points, padded by padM metres: [west, south, east, north] in degrees. */
export function boundingBox(points, padM = 30000) {
  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  const dLat = padM / 111320;
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const dLon = padM / (111320 * Math.max(0.1, Math.cos((midLat * Math.PI) / 180)));
  return [
    Math.max(-180, Math.min(...lons) - dLon),
    Math.max(-90, Math.min(...lats) - dLat),
    Math.min(180, Math.max(...lons) + dLon),
    Math.min(90, Math.max(...lats) + dLat),
  ];
}

/** Straight-line fallback speeds per travel mode. */
export const MODE_SPEED_KMH = { car: FALLBACK_SPEED_KMH, bike: 15, foot: 5 };

/**
 * When an address matches several places, choose the one that fits the trip:
 * for each stop, the candidate closest to the median of the other stops' top matches.
 * Stops with a single candidate (or a `fixed` choice) are left alone.
 * @param {{lat:number, lon:number}[][]} candidates  per stop, in the geocoder's ranking order
 * @param {(number|null)[]} [fixed]                   per stop, a choice the user made (kept as-is)
 * @returns {number[]} chosen candidate index per stop
 */
export function pickByProximity(candidates, fixed = []) {
  const top = candidates.map((c, i) => c[fixed[i] ?? 0]);
  return candidates.map((cands, i) => {
    if (fixed[i] != null) return fixed[i];
    if (cands.length < 2) return 0;
    const others = top.filter((_, j) => j !== i && top[j]);
    if (others.length < 2) return 0;
    const centre = centreOf(others);
    let best = 0;
    cands.forEach((c, k) => {
      if (haversine(c, centre) < haversine(cands[best], centre)) best = k;
    });
    return best;
  });
}
