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
export function googleMapsLinks(points, { roundTrip = false, maxWaypoints = 9 } = {}) {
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
      travelmode: 'driving',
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

/** 12345 → "12.3 km". */
export function formatDistance(metres) {
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
}
