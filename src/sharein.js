// Turning something shared into MapMe from another app (Google Maps, Apple Maps, a browser…)
// into one stop. The installed web app receives shares as ?title=…&text=…&url=… (see manifest).
//
// parseShared({ title, text, url }) → { text, lat?, lon? } or null when nothing looks like a place.
//   text: what goes in the stop row (an address when we can find one, else a place name or "lat, lon")
//   lat/lon: set when the share carried coordinates, so no lookup is needed.
// Short links (maps.app.goo.gl, goo.gl/maps) can't be opened from a web page, so for those we rely on
// the name and address Google Maps puts in the shared text.

const URL_RE = /\b(?:https?:\/\/|geo:)[^\s<>"]+/gi;
const num = (s) => (s !== null && s !== undefined && s !== '' && Number.isFinite(Number(s)) ? Number(s) : null);
const validLatLon = (lat, lon) => lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);

/** "38.89, -77.03" → {lat, lon} */
function latLonFrom(s) {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(s || '');
  if (!m) return null;
  const lat = num(m[1]);
  const lon = num(m[2]);
  return validLatLon(lat, lon) ? { lat, lon } : null;
}

const clean = (s) => decodeURIComponent(String(s).replace(/\+/g, ' ')).replace(/\s+/g, ' ').trim();
function safeClean(s) {
  try {
    return clean(s);
  } catch {
    return String(s).replace(/\+/g, ' ').trim();
  }
}

/** What one link says about a place: {lat, lon, name}. Empty object when it says nothing. */
export function parsePlaceUrl(raw) {
  const out = {};
  if (!raw) return out;
  // geo:38.89,-77.03?q=38.89,-77.03(The White House)   or   geo:0,0?q=1600 Pennsylvania Ave
  const geo = /^geo:([^?]*)(?:\?(.*))?$/i.exec(raw.trim());
  if (geo) {
    const q = new URLSearchParams(geo[2] || '').get('q');
    const at = latLonFrom(geo[1].split(';')[0]);
    if (at) Object.assign(out, at);
    if (q) {
      const named = /^\s*(-?[\d.]+\s*,\s*-?[\d.]+)\s*(?:\(([^)]*)\)?)?\s*$/.exec(q); // ")" may have been trimmed off the link
      if (named) {
        Object.assign(out, latLonFrom(named[1]) || {});
        if (named[2]) out.name = safeClean(named[2]);
      } else out.name = safeClean(q);
    }
    return out;
  }
  let u;
  try {
    u = new URL(raw);
  } catch {
    return out;
  }
  const host = u.hostname.replace(/^www\./, '');
  const p = u.searchParams;
  const path = u.pathname;
  const isGoogle = /(^|\.)google\.[a-z.]+$/.test(host) || host === 'maps.google.com';
  const isApple = host === 'maps.apple.com';
  const isOsm = host === 'openstreetmap.org' || host.endsWith('.openstreetmap.org');
  const isWaze = host === 'waze.com' || host.endsWith('.waze.com');
  const isBing = host === 'bing.com' && /^\/maps/.test(path);
  if (!isGoogle && !isApple && !isOsm && !isWaze && !isBing) return out;

  if (isWaze) {
    // waze.com/ul?ll=lat,lon&q=…  or the short form waze.com/ul/h<geohash>
    const hash = /\/ul\/h([0-9b-hjkmnp-z]{5,12})\b/.exec(path);
    const ll = latLonFrom(p.get('ll')) || (hash ? geohashCentre(hash[1]) : null);
    if (ll) Object.assign(out, ll);
    if (p.get('q')) out.name = safeClean(p.get('q'));
    return out;
  }
  if (isBing) {
    // bing.com/maps?where1=…  or  sp=point.lat_lon_Name  (cp= alone is only where the view was)
    const sp = /point\.(-?\d+\.\d+)_(-?\d+\.\d+)(?:_([^~]+))?/.exec(p.get('sp') || '');
    if (sp && validLatLon(Number(sp[1]), Number(sp[2]))) Object.assign(out, { lat: Number(sp[1]), lon: Number(sp[2]) });
    const name = p.get('where1') || p.get('q') || (sp && sp[3]);
    if (name) out.name = safeClean(name);
    return out;
  }

  // Coordinates
  const at = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(path);
  const place3d = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(raw); // Google's exact pin inside "data="
  const coordParam = ['ll', 'sll', 'coordinate', 'center'].map((k) => latLonFrom(p.get(k))).find(Boolean);
  if (place3d) Object.assign(out, { lat: Number(place3d[1]), lon: Number(place3d[2]) });
  else if (coordParam) Object.assign(out, coordParam);
  else if (at && validLatLon(Number(at[1]), Number(at[2]))) Object.assign(out, { lat: Number(at[1]), lon: Number(at[2]) });
  if (isOsm) {
    const mlat = num(p.get('mlat'));
    const mlon = num(p.get('mlon'));
    const hash = /map=\d+(?:\.\d+)?\/(-?\d+\.\d+)\/(-?\d+\.\d+)/.exec(u.hash);
    if (validLatLon(mlat, mlon)) Object.assign(out, { lat: mlat, lon: mlon });
    else if (hash) Object.assign(out, { lat: Number(hash[1]), lon: Number(hash[2]) });
  }

  // Name or address
  const textParam = ['q', 'query', 'destination', 'daddr', 'address', 'name'].map((k) => p.get(k)).find((v) => v && v.trim());
  const place = /\/maps\/(?:place|search)\/([^/]+)/.exec(path);
  const dir = /\/maps\/dir\/(?:[^/]*\/)*?([^/@][^/]*)\/?(?:@|$)/.exec(path);
  const name = textParam || (place && place[1]) || (dir && dir[1]);
  if (name) {
    const n = safeClean(name);
    const ll = latLonFrom(n);
    if (ll) {
      if (out.lat === undefined) Object.assign(out, ll);
    } else out.name = n;
  }
  if (isApple && p.get('name') && p.get('address')) out.name = `${safeClean(p.get('address'))}`;
  return out;
}

/** Centre of a geohash cell (Waze short links use one). */
function geohashCentre(hash) {
  const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
  const lat = [-90, 90];
  const lon = [-180, 180];
  let even = true;
  for (const ch of hash) {
    const v = B32.indexOf(ch);
    if (v < 0) return null;
    for (let bit = 4; bit >= 0; bit--) {
      const range = even ? lon : lat;
      const mid = (range[0] + range[1]) / 2;
      if ((v >> bit) & 1) range[0] = mid;
      else range[1] = mid;
      even = !even;
    }
  }
  return { lat: +((lat[0] + lat[1]) / 2).toFixed(6), lon: +((lon[0] + lon[1]) / 2).toFixed(6) };
}

// Short links only say where to go after a redirect, which a web page isn't allowed to follow.
const SHORT_LINK = /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/|maps\.apple\/|bit\.ly|tinyurl\.com)/i;
/** A row that holds just a link (http(s) or geo:). */
export const isLink = (s) => /^\s*(https?:\/\/|geo:)\S+\s*$/i.test(s || '');

/**
 * A map link typed or pasted into a stop row → the place: { text, lat?, lon? }.
 * Otherwise { error: 'short' } for short links a web page can't open, or { error: 'unknown' }.
 */
export function placeFromLink(link) {
  const url = String(link).trim();
  const found = parseShared({ url });
  if (found) return found;
  return { error: SHORT_LINK.test(url) ? 'short' : 'unknown' };
}

/** An address-looking line: a house number and a comma, or a few commas ("Paris, Île-de-France, France"). */
const looksLikeAddress = (s) => (/\d/.test(s) && s.includes(',')) || (s.match(/,/g) || []).length >= 2;

export function parseShared({ title = '', text = '', url = '' } = {}) {
  const all = [title, text, url].filter(Boolean).join('\n');
  if (!all.trim()) return null;
  const urls = [...all.matchAll(URL_RE)].map((m) => m[0].replace(/[).,;]+$/, ''));
  const fromUrls = urls.map(parsePlaceUrl).reduce((acc, x) => ({ ...x, ...acc }), {});
  const mapsLink = urls.some((x) => /^geo:|google\.[a-z.]+\/maps|maps\.google\.|maps\.app\.goo\.gl|goo\.gl\/maps|maps\.apple\.com|openstreetmap\.org/i.test(x));

  // The words people or apps shared, without links and boilerplate.
  const lines = all
    .replace(URL_RE, '\n')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim().replace(/^[-–•:|]+\s*|\s*[-–•:|]+$/g, ''))
    .filter((l) => l && !/^(shared|sent) (from|via|with)\b/i.test(l) && !/^(check out|look at) /i.test(l))
    .filter((l, i, a) => a.indexOf(l) === i);
  const coords = lines.map(latLonFrom).find(Boolean);
  const address = lines.find(looksLikeAddress);
  const shortLine = lines.find((l) => l.length <= 80);

  const lat = fromUrls.lat ?? coords?.lat;
  const lon = fromUrls.lon ?? coords?.lon;
  const hasCoords = lat !== undefined && lon !== undefined;
  // Prefer a full address (it geocodes best), then the name from the link, then a short line of text.
  let stop = address || fromUrls.name || (hasCoords || mapsLink || !urls.length ? shortLine : null);
  if (stop && latLonFrom(stop)) stop = null;
  if (!stop && hasCoords) stop = `${+lat.toFixed(6)}, ${+lon.toFixed(6)}`;
  if (!stop) return null;
  return hasCoords ? { text: stop, lat, lon } : { text: stop };
}

/**
 * A place named in a video caption (TikTok, Reels…): a "📍 Place" line, or an address-looking line.
 * Hashtags and mentions are dropped. Returns the text to look up, or null.
 */
export function placeFromCaption(caption) {
  const lines = String(caption || '')
    .split(/\r?\n|(?=📍)/u)
    .map((l) => l.replace(/[#@][\p{L}\p{N}_.]+/gu, '').replace(/\s+/g, ' ').trim());
  const pin = lines.find((l) => /^(📍|📌)/u.test(l));
  if (pin) {
    const place = pin.replace(/^(📍|📌)\s*[:\-–]?\s*/u, '').replace(/[\p{Extended_Pictographic}\uFE0F]+.*$/u, '').trim();
    if (place.length >= 3) return place.slice(0, 120);
  }
  const addr = lines.find(looksLikeAddress);
  return addr ? addr.slice(0, 120) : null;
}

/** Which app a link comes from, when it's one whose shares never carry a place. */
export function socialSource(text) {
  if (/tiktok\.com\//i.test(text)) return 'tiktok';
  if (/instagram\.com\/|instagr\.am\//i.test(text)) return 'instagram';
  return null;
}
