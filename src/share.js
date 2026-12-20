// Share links: the whole trip lives in the URL hash, so it can be bookmarked or sent.
// Nothing is sent to a server: browsers never transmit the #fragment.
//
// Format: #shape=start&mode=car&u=mi&t=09:00&d=10&s=<lat>,<lon>,<dwell>,<text>&s=...
// Each `s` holds known coordinates (so the recipient skips geocoding) and an
// optional per-stop dwell in minutes; empty fields are allowed (",,,Main St").
// The text comes after the third comma, so it may itself contain commas.

export const SHAPES = ['start', 'startEnd', 'loop', 'free'];
export const MODES = ['car', 'bike', 'foot'];
export const UNITS = ['mi', 'km'];

const num = (v) => (v === '' || v === undefined || v === null || !Number.isFinite(Number(v)) ? null : Number(v));
const round6 = (x) => String(+x.toFixed(6));

/**
 * @param {{stops: {text:string, lat?:number|null, lon?:number|null, dwell?:number|null}[],
 *          shape?:string, mode?:string, units?:string, depart?:string|null, dwell?:number|null}} state
 * @returns {string} hash without the leading '#'
 */
export function encodeState(state) {
  const p = new URLSearchParams();
  if (state.shape) p.set('shape', state.shape);
  if (state.mode) p.set('mode', state.mode);
  if (state.units) p.set('u', state.units);
  if (state.depart) p.set('t', state.depart);
  if (state.dwell != null) p.set('d', String(state.dwell));
  for (const s of state.stops) {
    const hasLL = s.lat != null && s.lon != null;
    p.append('s', [hasLL ? round6(s.lat) : '', hasLL ? round6(s.lon) : '', s.dwell ?? '', s.text].join(','));
  }
  return p.toString();
}

/** Inverse of encodeState; unknown or malformed values fall back to null/defaults. */
export function decodeState(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const pick = (key, allowed) => (allowed.includes(p.get(key)) ? p.get(key) : null);
  const stops = p.getAll('s').map((raw) => {
    const parts = raw.split(',');
    if (parts.length < 4) return { text: raw.trim(), lat: null, lon: null, dwell: null };
    const [la, lo, dw, ...rest] = parts;
    let lat = num(la);
    let lon = num(lo);
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) lat = lon = null;
    const dwell = num(dw);
    return { text: rest.join(',').trim(), lat, lon, dwell: dwell !== null && dwell >= 0 ? dwell : null };
  }).filter((s) => s.text);
  const t = p.get('t');
  const d = num(p.get('d'));
  return {
    stops,
    shape: pick('shape', SHAPES),
    mode: pick('mode', MODES),
    units: pick('u', UNITS),
    depart: t && /^\d{1,2}:\d{2}$/.test(t) ? t : null,
    dwell: d !== null && d >= 0 ? d : null,
  };
}
