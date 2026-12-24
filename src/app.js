// UI: stops, options, geocoding, travel times, solving, map, results, sharing.
/* global maplibregl */
import { mountFeedback } from './feedbackconfig.js?v=202612241840';
import { solveRoute } from './solver.js?v=202612241840';
import { geocode, travelMatrix, routeLine, providerName, searchPlaces, tiktokCaption } from './api.js?v=202612241840';
import { parseLatLon, googleMapsLinks, formatDuration, formatDistance, pickByProximity, outliers, boundingBox, MODE_SPEED_KMH } from './geo.js?v=202612241840';
import { buildSchedule, parseClock, formatClock } from './schedule.js?v=202612241840';
import { encodeState, decodeState } from './share.js?v=202612241840';
import { makeCache, canonicalOrder } from './cache.js?v=202612241840';
import { LIBERTY_URL, detailedStyle, simpleStyle } from './mapstyle.js?v=202612241840';
import { parseShared, placeFromLink, isLink, placeFromCaption, socialSource } from './sharein.js?v=202612241840';
import { emptyStars, toggleStar, swipe, roles, solveOptions, shapeName, fromShape, keepExisting, rename } from './stars.js?v=202612241840';

const MAX_STOPS = 40; // be gentle with the shared free services
const TEXT_KEY = 'mapme:last-input';
const PREFS_KEY = 'mapme:prefs:v1';
const ORS_KEY = 'mapme:orskey';
const MODE_WORD = { car: 'driving', bike: 'cycling', foot: 'walking' };
const GMAPS_MODE = { car: 'driving', bike: 'bicycling', foot: 'walking' };

const $ = (id) => document.getElementById(id);
const els = Object.fromEntries(
  ['panel', 'grip', 'rows', 'pastetoggle', 'clearall', 'pastebox', 'pastearea', 'pasteadd', 'pastecancel', 'tripopts', 'optsummary', 'depart', 'dwell', 'go', 'example', 'triptype', 'search', 'suggestions', 'rowhint', 'pasteclip', 'uselocation', 'status', 'result', 'totaltime', 'totalsub', 'list', 'actions', 'units', 'orskey', 'clearcache'].map((id) => [id, $(id)]),
);
const modeButtons = [...document.querySelectorAll('.modes button')];
const phoneQuery = matchMedia('(max-width: 760px)');
const darkQuery = matchMedia('(prefers-color-scheme: dark)');

const hour12 = (() => {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 !== false;
  } catch {
    return true;
  }
})();
const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();
// Routing results are kept for 3 hours, so revisiting a route is instant.
const routeCache = makeCache({ storage, prefix: 'mapme:route:v1:', ttlMs: 3 * 3600e3, max: 30 });

// ---------- State ----------
let mode = 'car';
let mapStyle = 'simple';
const overrides = new Map(); // stop text → {lat, lon, label, moved}: pins dragged on the map or loaded from a share link
const choices = new Map(); // stop text → the geocoder match the user picked ({lat, lon, label})
const dwellByText = new Map(); // stop text → minutes spent there (overrides the global value)
let current = null; // last solved route
let runId = 0;
const markers = [];

const EXAMPLE = [
  'The White House, Washington, DC',
  'Lincoln Memorial, Washington, DC',
  'United States Capitol',
  'National Air and Space Museum, Washington, DC',
  'Jefferson Memorial',
  'Union Station, Washington, DC',
  'National Zoo, Washington, DC',
];

// ---------- Small helpers ----------
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return e;
};
function setStatus(text, kind = '') {
  els.status.textContent = text;
  els.status.className = kind;
}
const orsKey = () => els.orskey.value.trim();
const globalDwell = () => Math.max(0, Number(els.dwell.value) || 0);
const dwellFor = (text) => dwellByText.get(text) ?? globalDwell();
const clock = (dep, s) => formatClock(dep, s, { hour12 });
const sameSpot = (a, b) => Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lon - b.lon) < 1e-5;
const cssVar = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const round = (x, f) => Math.round(x * f) / f;

// ---------- Map (MapLibre: smooth zoom; "simple" and "detailed" styles both from OpenFreeMap) ----------
let map = null;
let libertyJson = null;
const OSM_FALLBACK = (dark) => ({
  version: 8,
  sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' } },
  layers: [{ id: 'osm', type: 'raster', source: 'osm', paint: dark ? { 'raster-brightness-max': 0.75, 'raster-saturation': -0.2 } : {} }],
});
async function styleFor(style = mapStyle) {
  const dark = darkQuery.matches;
  try {
    libertyJson ??= await (await fetch(LIBERTY_URL)).json();
    const copy = structuredClone(libertyJson);
    return style === 'detailed' ? detailedStyle(copy, dark) : simpleStyle(copy, dark);
  } catch (err) {
    console.warn('Map style unavailable; using plain OpenStreetMap tiles', err);
    return OSM_FALLBACK(dark);
  }
}

class StyleToggle {
  onAdd() {
    this.box = el('div', { className: 'maplibregl-ctrl style-toggle' });
    this.box.setAttribute('role', 'group');
    this.box.setAttribute('aria-label', 'Map detail');
    this.buttons = [['simple', 'Simple'], ['detailed', 'Detailed']].map(([style, label]) => {
      const b = el('button', { type: 'button', textContent: label, title: `${label} map` });
      b.dataset.style = style;
      b.setAttribute('aria-pressed', String(style === mapStyle));
      b.addEventListener('click', () => setMapStyle(style));
      return b;
    });
    this.box.append(...this.buttons);
    return this.box;
  }
  onRemove() {
    this.box.remove();
  }
  sync() {
    this.buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.style === mapStyle)));
  }
}
const styleToggle = new StyleToggle();
let attributionCtl = null;
let navCtl = null;

function placeControls() {
  if (!map) return;
  if (attributionCtl) map.removeControl(attributionCtl);
  if (navCtl) map.removeControl(navCtl);
  attributionCtl = new maplibregl.AttributionControl({ compact: true });
  map.addControl(attributionCtl, phoneQuery.matches ? 'top-left' : 'bottom-right');
  navCtl = phoneQuery.matches ? null : new maplibregl.NavigationControl({ showCompass: false });
  if (navCtl) map.addControl(navCtl, 'bottom-right');
  foldCredits();
}
/** Keep the map credits folded into their (i) button (MapLibre opens them on load); full credits are in the panel footer. */
function foldCredits() {
  const fold = () => document.querySelectorAll('.maplibregl-ctrl-attrib').forEach((n) => n.classList.remove('maplibregl-compact-show'));
  requestAnimationFrame(fold);
  map?.once('idle', fold);
}

async function initMap() {
  try {
    map = new maplibregl.Map({
      container: 'map',
      style: await styleFor(),
      center: [-96, 38.5],
      zoom: 3.3,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
      fadeDuration: 150,
    });
  } catch (err) {
    console.error(err);
    map = null;
    $('map').append(el('div', { className: 'map-error', textContent: "This browser can't show the map (WebGL is turned off). The route list still works." }));
    return;
  }
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation?.();
  map.addControl(styleToggle, 'top-right');
  placeControls();
  map.on('zoom', spreadMarkers);
  map.on('movestart', (e) => {
    if (e.originalEvent) viewIsAuto = false;
  });
  map.on('style.load', () => {
    addRouteLayers();
    if (current) drawLine();
    foldCredits();
  });
}

let styleSwap = 0;
/**
 * Switch Simple/Detailed (or light/dark) without the route blinking: the route source and layers are
 * carried into the new style, and a snapshot of the old map fades out over the new one.
 */
async function setMapStyle(style) {
  mapStyle = style;
  styleToggle.sync?.();
  savePrefs();
  if (!map) return;
  const swap = ++styleSwap;
  Object.assign(routeLook, { edge: cssVar('--route-edge', routeLook.edge), line: cssVar('--accent', routeLook.line) }); // light/dark may have changed
  const next = await styleFor(style);
  if (swap !== styleSwap) return;
  const fadeOut = await snapshotMap(); // grab the old picture first, then swap underneath it
  if (swap !== styleSwap) return fadeOut?.();
  map.setStyle(next, {
    transformStyle: (_prev, nextStyle) => {
      const layers = [...nextStyle.layers];
      const at = layers.findIndex((l) => l.type === 'symbol');
      layers.splice(at < 0 ? layers.length : at, 0, ...routeLayerSpecs());
      return { ...nextStyle, sources: { ...nextStyle.sources, route: { type: 'geojson', data: routeData } }, layers };
    },
  });
  const done = () => fadeOut?.();
  map.once('idle', done);
  setTimeout(done, 2500); // slow tiles: don't keep the old picture up forever
}

/** Copy the current map picture into a canvas laid over the map; resolves to a fade-out function. */
function snapshotMap() {
  return new Promise((resolve) => {
    const gl = map.getCanvas();
    let settled = false;
    const take = () => {
      if (settled) return;
      settled = true;
      let shot;
      try {
        shot = el('canvas', { className: 'map-fade', width: gl.width, height: gl.height });
        shot.style.width = gl.style.width;
        shot.style.height = gl.style.height;
        shot.getContext('2d').drawImage(gl, 0, 0); // the GL buffer is only readable during its own frame
        gl.after(shot); // above the map, below the pins
      } catch {
        return resolve(null);
      }
      let gone = false;
      const fadeOut = () => {
        if (gone) return;
        gone = true;
        map.off('movestart', fadeOut);
        requestAnimationFrame(() => (shot.style.opacity = '0'));
        setTimeout(() => shot.remove(), 600);
      };
      map.on('movestart', fadeOut); // panning would make the old picture drift: drop it right away
      resolve(fadeOut);
    };
    map.once('render', take);
    map.triggerRepaint();
    setTimeout(() => (settled ? null : (map.off('render', take), (settled = true), resolve(null))), 300);
  });
}

// The route lives in its own source, drawn under the labels so names stay readable on top of it.
const EMPTY = { type: 'FeatureCollection', features: [] };
let routeData = EMPTY;
const routeLook = { edge: '#0f7a52', line: '#34d399', dashed: false };
function routeLayerSpecs() {
  const layout = { 'line-join': 'round', 'line-cap': 'round' };
  const line = { 'line-width': 6, 'line-color': routeLook.line };
  if (routeLook.dashed) line['line-dasharray'] = [1.5, 1.5];
  return [
    { id: 'route-casing', type: 'line', source: 'route', layout, paint: { 'line-width': 9, 'line-color': routeLook.edge } },
    { id: 'route-line', type: 'line', source: 'route', layout, paint: line },
  ];
}
function addRouteLayers() {
  if (!map || map.getSource('route')) return;
  map.addSource('route', { type: 'geojson', data: routeData });
  const firstLabel = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  for (const spec of routeLayerSpecs()) map.addLayer(spec, firstLabel);
}
function setRouteData(data) {
  routeData = data;
  map?.getSource('route')?.setData(data);
}

/** Room the panel takes up, so routes aren't hidden under it. */
function fitPadding() {
  if (phoneQuery.matches) return { top: 70, left: 36, right: 36, bottom: Math.min(els.panel.offsetHeight + 24, innerHeight - 160) };
  return { top: 50, right: 80, bottom: 50, left: els.panel.offsetWidth + 60 };
}

// ---------- Bottom sheet (phones) ----------
// mini: slid all the way down, only the grip and the "Destinations" row (with the trip total) show.
const SHEET = {
  mini: () => 26 + (document.querySelector('.brand')?.offsetHeight || 28) + 18,
  half: () => Math.round(innerHeight * 0.5),
  full: () => innerHeight - 56,
};
const NEXT_SHEET = { mini: 'half', half: 'full', full: 'mini' };
let refitTimer = 0;
function setSheet(state) {
  els.panel.dataset.sheet = state;
  els.panel.style.setProperty('--sheet-h', `${SHEET[state]()}px`);
  // Re-frame the route in the space the sheet leaves free (after its slide), unless the user has moved the map.
  clearTimeout(refitTimer);
  if (current && viewIsAuto) refitTimer = setTimeout(() => fitRoute(500), 260);
}
function initSheet() {
  let startY = 0;
  let startH = 0;
  let moved = false;
  const down = (e) => {
    if (!phoneQuery.matches || e.target.closest('button, a, input, select, textarea')) return;
    startY = e.clientY;
    startH = els.panel.offsetHeight;
    moved = false;
    els.panel.classList.add('dragging');
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    if (!els.panel.classList.contains('dragging')) return;
    const dy = startY - e.clientY;
    if (Math.abs(dy) > 4) moved = true;
    els.panel.style.setProperty('--sheet-h', `${Math.min(SHEET.full(), Math.max(SHEET.mini(), startH + dy))}px`);
  };
  const up = () => {
    if (!els.panel.classList.contains('dragging')) return;
    els.panel.classList.remove('dragging');
    const h = els.panel.offsetHeight;
    if (!moved) return setSheet(NEXT_SHEET[els.panel.dataset.sheet] || 'half');
    setSheet(Object.keys(SHEET).reduce((a, b) => (Math.abs(SHEET[b]() - h) < Math.abs(SHEET[a]() - h) ? b : a)));
  };
  for (const handle of [els.grip, document.querySelector('.brand')]) {
    handle.addEventListener('pointerdown', down);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }
  els.grip.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSheet(NEXT_SHEET[els.panel.dataset.sheet] || 'half');
    }
  });
  addEventListener('resize', () => phoneQuery.matches && setSheet(els.panel.dataset.sheet || 'half'));
}

// ---------- Stops: tap to star, swipe a star for Start/End/Round trip, hold to edit, drag to reorder ----------
let starState = emptyStars();
const STARS_KEY = 'mapme:last-stars';
const MY_LOC = 'My location';
const stopRows = () => [...els.rows.children];
const texts = () => stopRows().map((li) => li.dataset.text);
const ROLE_WORD = { start: 'Start', end: 'End', loop: 'Round trip' };
const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.8 2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z"/></svg>';

let rerunTimer = 0;
/** After the user reorders stops or changes stars: re-solve (instant, travel times are cached) if a route is showing. */
function orderChanged() {
  rowsChanged();
  clearTimeout(rerunTimer);
  if (current) rerunTimer = setTimeout(run, 250);
}
function setStars(next) {
  starState = keepExisting(next, texts());
  orderChanged();
}

function makeRow(text) {
  const name = el('span', { className: 'name', textContent: text, title: text });
  const remove = el('button', { type: 'button', className: 'remove', textContent: '×', title: 'Remove' });
  remove.setAttribute('aria-label', `Remove ${text}`);
  const li = el('li', { className: 'stop', tabIndex: 0 }, el('span', { className: 'star', innerHTML: STAR_SVG }), name, el('span', { className: 'role' }), remove);
  li.dataset.text = text;

  remove.addEventListener('click', (e) => {
    e.stopPropagation();
    const next = li.nextElementSibling || li.previousElementSibling;
    li.remove();
    setStars(starState);
    (next || els.search).focus();
  });

  // Keyboard: Enter/Space star · Left/Right swipe · Alt+Up/Down move · F2 or E edit · Delete remove.
  li.addEventListener('keydown', (e) => {
    if (e.target !== li) return;
    if (e.key === 'Enter' || e.key === ' ') setStars(toggleStar(starState, li.dataset.text));
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') swipeRow(li);
    else if (e.altKey && e.key === 'ArrowUp' && li.previousElementSibling) li.previousElementSibling.before(li), orderChanged();
    else if (e.altKey && e.key === 'ArrowDown' && li.nextElementSibling) li.nextElementSibling.after(li), orderChanged();
    else if (e.key === 'ArrowUp') li.previousElementSibling?.focus();
    else if (e.key === 'ArrowDown') li.nextElementSibling?.focus();
    else if (e.key === 'F2' || e.key === 'e') editRow(li);
    else if (e.key === 'Delete' || e.key === 'Backspace') remove.click();
    else return;
    e.preventDefault();
    if (document.activeElement === document.body) li.focus();
  });
  li.addEventListener('dblclick', (e) => {
    if (!e.target.closest('.remove, input')) editRow(li);
  });
  li.addEventListener('pointerdown', (e) => startGesture(e, li));
  return li;
}

function swipeRow(li) {
  const text = li.dataset.text;
  if (!starState.stars.includes(text)) {
    setStatus('Tap a stop to star it first: one star is the start, two are the start and the end.');
    return;
  }
  setStars(swipe(starState, text));
  li.classList.remove('swiped');
  void li.offsetWidth; // restart the little pop animation
  li.classList.add('swiped');
}

// One gesture handler for mouse, pen and touch.
//   quick tap → star · hold still (0.45 s) and let go → edit · hold then move, or mouse-drag → reorder
//   sideways flick → swipe · vertical touch move without holding → the panel scrolls as usual
let gesture = null;
const HOLD_MS = 450;
function startGesture(e, li) {
  if (e.button > 0 || e.target.closest('.remove, input') || li.classList.contains('editing')) return;
  try {
    li.setPointerCapture(e.pointerId);
  } catch {
    /* pointer already gone */
  }
  const g = { li, id: e.pointerId, x0: e.clientX, y0: e.clientY, touch: e.pointerType !== 'mouse', state: 'pending', changed: false, shift: 0 };
  g.grab = e.clientY - li.getBoundingClientRect().top;
  g.timer = setTimeout(() => {
    if (g.state !== 'pending') return;
    g.state = 'held';
    li.classList.add('held');
    navigator.vibrate?.(12);
  }, HOLD_MS);
  gesture = g;
  const move = (ev) => {
    const dx = ev.clientX - g.x0;
    const dy = ev.clientY - g.y0;
    if (g.state === 'pending') {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3) g.state = 'swipe';
      else if (Math.abs(dy) > 6) {
        if (g.touch) return end(null, true); // a scroll, not ours
        g.state = 'drag';
      } else return;
      clearTimeout(g.timer);
      if (g.state === 'drag') li.classList.add('dragging');
    }
    if (g.state === 'held' && Math.hypot(dx, dy) > 6) {
      g.state = 'drag';
      li.classList.add('dragging');
    }
    if (g.state === 'swipe') {
      li.style.transform = `translateX(${Math.max(-90, Math.min(90, dx))}px)`;
      li.classList.toggle('swipe-ready', Math.abs(dx) > 60);
    } else if (g.state === 'drag') {
      dragTo(g, ev.clientY);
    }
  };
  const end = (ev, cancelled = false) => {
    li.removeEventListener('pointermove', move);
    li.removeEventListener('pointerup', end);
    li.removeEventListener('pointercancel', cancel);
    clearTimeout(g.timer);
    li.classList.remove('held', 'dragging', 'swipe-ready');
    li.style.transform = '';
    gesture = null;
    if (cancelled) return;
    const dx = ev ? ev.clientX - g.x0 : 0;
    if (g.state === 'pending') setStars(toggleStar(starState, li.dataset.text));
    else if (g.state === 'held') editRow(li);
    else if (g.state === 'swipe' && Math.abs(dx) > 60) swipeRow(li);
    else if (g.state === 'drag' && g.changed) orderChanged();
  };
  const cancel = () => end(null, true);
  li.addEventListener('pointermove', move);
  li.addEventListener('pointerup', end);
  li.addEventListener('pointercancel', cancel);
}
function dragTo(g, y) {
  const { li } = g;
  let prev = li.previousElementSibling;
  while (prev && y < prev.getBoundingClientRect().top + prev.offsetHeight / 2) {
    prev.before(li);
    g.changed = true;
    prev = li.previousElementSibling;
  }
  let next = li.nextElementSibling;
  while (next && y > next.getBoundingClientRect().top + next.offsetHeight / 2) {
    next.after(li);
    g.changed = true;
    next = li.nextElementSibling;
  }
  const naturalTop = li.getBoundingClientRect().top - g.shift;
  g.shift = y - g.grab - naturalTop;
  li.style.transform = `translateY(${g.shift}px)`;
}
// Once a row is held, swiped or dragged, the finger moves it instead of scrolling the panel.
els.rows.addEventListener(
  'touchmove',
  (e) => {
    if (gesture && gesture.state !== 'pending' && e.cancelable) e.preventDefault();
  },
  { passive: false },
);

function editRow(li) {
  if (li.classList.contains('editing')) return;
  const old = li.dataset.text;
  const name = li.querySelector('.name');
  const input = el('input', { type: 'text', value: old, autocomplete: 'off', spellcheck: false, enterKeyHint: 'done' });
  input.setAttribute('aria-label', 'Edit destination');
  li.classList.add('editing');
  name.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    let text = input.value.trim();
    if (save && text && text !== old) {
      const stop = stopFromText(text);
      if (stop.error) setStatus(LINK_HELP[stop.error], 'warn');
      else text = stop.text;
      if (texts().includes(text)) text = old; // already in the list
    } else text = old;
    li.classList.remove('editing');
    input.replaceWith(name);
    if (text !== old) {
      li.dataset.text = text;
      name.textContent = name.title = text;
      li.querySelector('.remove').setAttribute('aria-label', `Remove ${text}`);
      if (dwellByText.has(old)) dwellByText.set(text, dwellByText.get(old)), dwellByText.delete(old);
      choices.delete(old);
      setStars(rename(starState, old, text));
    }
    li.focus();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
    else return;
    e.preventDefault();
  });
  input.addEventListener('blur', () => finish(true));
}

/** Add stops (links and coordinates are read), skipping ones already in the list. */
function addStops(list, { star = false, atTop = false } = {}) {
  const have = new Set(texts());
  const added = [];
  for (const raw of list) {
    const t = raw.trim();
    if (!t) continue;
    const stop = stopFromText(t);
    if (stop.error) {
      setStatus(LINK_HELP[stop.error], 'warn');
      continue;
    }
    if (have.has(stop.text)) continue;
    have.add(stop.text);
    added.push(stop.text);
  }
  const rows = added.map(makeRow);
  if (atTop) els.rows.prepend(...rows);
  else els.rows.append(...rows);
  if (star && added[0] && !starState.stars.length) starState = toggleStar(starState, added[0]);
  rowsChanged();
  return added;
}
function setRows(list, stars = emptyStars()) {
  els.rows.replaceChildren();
  starState = emptyStars();
  addStops(list);
  starState = keepExisting(stars, texts());
  rowsChanged();
}

// ---------- Map links as stops ----------
const LINK_HELP = {
  short:
    "Short links (like maps.app.goo.gl) can't be opened by a website. Open the link in your browser and copy the full address from the address bar (it starts with google.com/maps/…), or paste the place's address.",
  unknown: "That link isn't a map link MapMe can read. Paste a Google Maps, Apple Maps, Waze, Bing or OpenStreetMap link, or the place's address.",
};
/** A pasted map link → the place it points to (its name or address, plus the exact pin when the link has one). */
function stopFromText(text) {
  if (!isLink(text)) return { text };
  const place = placeFromLink(text);
  if (place.error) return { text, error: place.error };
  if (place.lat !== undefined) overrides.set(place.text, { lat: place.lat, lon: place.lon, label: place.text, moved: false });
  return { text: place.text };
}

/** Star and Start/End/Round trip labels on the rows. */
function updateRoles() {
  const r = roles(starState);
  for (const li of stopRows()) {
    const role = r.get(li.dataset.text) || '';
    li.classList.toggle('starred', starState.stars.includes(li.dataset.text));
    li.dataset.role = role;
    li.querySelector('.role').textContent = ROLE_WORD[role] || '';
    li.setAttribute('aria-label', `${li.dataset.text}${role ? `, ${ROLE_WORD[role]}` : ''}. Tap to ${starState.stars.includes(li.dataset.text) ? 'unstar' : 'star'}, hold to edit.`);
  }
  els.triptype.textContent = tripTypeText();
  els.triptype.dataset.kind = shapeName(starState);
  els.rowhint.hidden = !stopRows().length;
  els.rowhint.textContent = !starState.stars.length
    ? 'Tap a stop to make it the start. Hold to edit, drag to reorder.'
    : starState.stars.length === 1
      ? starState.loop
        ? 'Swipe the start again for a one-way trip, or tap another stop to make it the end.'
        : 'Tap another stop to make it the end, or swipe the start for a round trip.'
      : 'Swipe the start or end to swap them. Tap a star to remove it.';
}
/** One line under the title saying what kind of trip this is, in plain words. */
const shortName = (t) => (t === MY_LOC ? 'your location' : t.split(',')[0].trim());
function tripTypeText() {
  const n = stopRows().length;
  if (!n) return 'Add the places you want to visit, and MapMe finds the quickest order.';
  const [a, b] = starState.stars;
  const others = n - starState.stars.length;
  const visit = others > 0 ? `visiting ${others} stop${others === 1 ? '' : 's'}` : '';
  switch (shapeName(starState)) {
    case 'loop':
      return `Round trip: from ${shortName(a)}${visit ? `, ${visit},` : ''} and back again.`;
    case 'start':
      return `One-way trip from ${shortName(a)}${visit ? `, ${visit}` : ''}; it ends wherever is quickest.`;
    case 'startEnd':
      return `One-way trip from ${shortName(a)} to ${shortName(b)}${visit ? `, ${visit} on the way` : ''}.`;
    default:
      return `Any order: MapMe picks the best start and end for your ${n} stop${n === 1 ? '' : 's'}.`;
  }
}
function rowsChanged() {
  starState = keepExisting(starState, texts());
  updateRoles();
  try {
    storage?.setItem(TEXT_KEY, texts().join('\n'));
    storage?.setItem(STARS_KEY, JSON.stringify(starState));
  } catch {
    /* storage full */
  }
}

// ---------- Search (Photon, suggestions as you type) ----------
let searchTimer = 0;
let searchAbort = null;
let suggestions = [];
let activeSuggestion = -1;
let myPosition = null; // {lat, lon} once the browser shares it
function searchNear() {
  if (myPosition) return myPosition;
  if (map) {
    const c = map.getCenter();
    if (map.getZoom() > 5) return { lat: c.lat, lon: c.lng };
  }
  return null;
}
function showSuggestions(list) {
  suggestions = list;
  activeSuggestion = -1;
  els.suggestions.replaceChildren(
    ...list.map((s, i) => {
      const li = el('li', { role: 'option', id: `sugg-${i}` }, el('span', { className: 'title', textContent: s.title }), s.detail ? el('span', { className: 'detail', textContent: s.detail }) : null);
      li.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus in the box
      li.addEventListener('click', () => pickSuggestion(i));
      return li;
    }),
  );
  els.suggestions.hidden = !list.length;
  els.search.setAttribute('aria-expanded', String(!!list.length));
}
function highlight(i) {
  activeSuggestion = i;
  [...els.suggestions.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
  if (i >= 0) els.search.setAttribute('aria-activedescendant', `sugg-${i}`);
  else els.search.removeAttribute('aria-activedescendant');
}
function pickSuggestion(i) {
  const s = suggestions[i];
  if (!s) return;
  let text = s.detail ? `${s.title}, ${s.detail}` : s.title;
  overrides.set(text, { lat: s.lat, lon: s.lon, label: text, moved: false });
  if (addStops([text]).length) setStatus('');
  els.search.value = '';
  showSuggestions([]);
  els.search.focus();
  if (current) orderChanged();
}
els.search.addEventListener('input', () => {
  const q = els.search.value.trim();
  clearTimeout(searchTimer);
  searchAbort?.abort();
  if (q.length < 3 || isLink(q)) return showSuggestions([]);
  searchTimer = setTimeout(async () => {
    searchAbort = new AbortController();
    const list = await searchPlaces(q, { near: searchNear(), signal: searchAbort.signal });
    if (els.search.value.trim() === q) showSuggestions(list);
  }, 300);
});
els.search.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' && suggestions.length) highlight((activeSuggestion + 1) % suggestions.length);
  else if (e.key === 'ArrowUp' && suggestions.length) highlight(activeSuggestion <= 0 ? suggestions.length - 1 : activeSuggestion - 1);
  else if (e.key === 'Escape') showSuggestions([]);
  else if (e.key === 'Enter') {
    if (e.ctrlKey || e.metaKey) return run({ reveal: true });
    const q = els.search.value.trim();
    if (activeSuggestion >= 0) pickSuggestion(activeSuggestion);
    else if (q) {
      // Typed text as it is (looked up when mapping), or a link.
      addStops([q]);
      els.search.value = '';
      showSuggestions([]);
    } else if (texts().length >= 2) run({ reveal: true });
  } else return;
  e.preventDefault();
});
els.search.addEventListener('paste', (e) => {
  const t = e.clipboardData?.getData('text') || '';
  if (!t.includes('\n') && !isLink(t)) return;
  e.preventDefault();
  addStops(t.split(/\r?\n/));
});
els.search.addEventListener('blur', () => setTimeout(() => showSuggestions([]), 150));

// ---------- Options ----------
function setMode(m) {
  mode = m;
  modeButtons.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === m)));
}
function updateOptSummary() {
  const parts = [];
  const dep = parseClock(els.depart.value);
  if (dep !== null) parts.push(`leave ${clock(dep, 0)}`);
  if (globalDwell()) parts.push(`${globalDwell()} min per stop`);
  els.optsummary.textContent = parts.join(' · ') || 'Leave time, time at stops';
}
function savePrefs() {
  try {
    storage?.setItem(PREFS_KEY, JSON.stringify({ mode, units: els.units.value, dwell: els.dwell.value, mapStyle, useLocation: els.uselocation.checked }));
  } catch {
    /* storage full */
  }
}
function applyOptions(o) {
  if (o.mode && MODE_WORD[o.mode]) setMode(o.mode);
  if (o.units) els.units.value = o.units;
  if (o.dwell != null && o.dwell !== '') els.dwell.value = o.dwell;
  if (typeof o.useLocation === 'boolean') els.uselocation.checked = o.useLocation;
  if (o.depart) els.depart.value = o.depart;
  if (o.mapStyle === 'simple' || o.mapStyle === 'detailed') mapStyle = o.mapStyle;
}
function updateHash() {
  if (!current) return;
  // Share links list the start first and the end last; the shape word says which are fixed.
  const opts = solveOptions(starState, current.stops.map((s) => s.text));
  const idx = current.stops.map((_, i) => i);
  const ordered = [...(opts.start !== undefined ? [opts.start] : []), ...idx.filter((i) => i !== opts.start && i !== opts.end), ...(opts.end !== undefined ? [opts.end] : [])];
  const state = {
    stops: ordered.map((i) => current.stops[i]).map((s) => ({ text: s.text, lat: s.lat, lon: s.lon, dwell: dwellByText.get(s.text) ?? null })),
    shape: shapeName(starState),
    mode,
    units: els.units.value,
    depart: els.depart.value || null,
    dwell: globalDwell() || null,
  };
  history.replaceState(null, '', `#${encodeState(state)}`);
}

// ---------- Routing with a short-lived cache ----------
async function getMatrix(stops, key) {
  const canon = canonicalOrder(stops);
  const ckey = `m|${mode}|${key ? 'ors' : 'free'}|${canon.key}`;
  const hit = routeCache.get(ckey);
  if (hit) return { durations: canon.fromCanonical(hit.d), distances: canon.fromCanonical(hit.s), source: 'road', provider: hit.p, patched: hit.n, cached: true };
  setStatus(`Getting ${MODE_WORD[mode]} times…`);
  const m = await travelMatrix(stops, mode, key);
  if (m.source === 'road' && !m.orsError) {
    const r = (mat, f) => mat.map((row) => row.map((x) => round(x, f)));
    routeCache.set(ckey, { d: r(canon.toCanonical(m.durations), 10), s: r(canon.toCanonical(m.distances), 1), p: m.provider, n: m.patched });
  }
  return m;
}
async function getLine(points, key) {
  const ckey = `l|${mode}|${key ? 'ors' : 'free'}|${points.map((p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`).join(';')}`;
  const hit = routeCache.get(ckey);
  if (hit) return hit;
  setStatus('Drawing the route…');
  const line = await routeLine(points, mode, key);
  if (line) {
    const compact = line.map(([a, b]) => [round(a, 1e5), round(b, 1e5)]);
    routeCache.set(ckey, compact);
    return compact;
  }
  return null;
}

// ---------- Main flow ----------
/**
 * Solve and show the trip. reveal: the user asked for it (Map It!, Enter, an example or a shared link),
 * so bring the results into view. Re-runs after changing options, stars or order stay where you are.
 */
async function run({ reveal = false } = {}) {
  clearTimeout(rerunTimer);
  const list = texts();
  if (list.length < 2) return setStatus('Add at least two destinations.', 'error');
  if (list.length > MAX_STOPS) return setStatus(`Please keep it to ${MAX_STOPS} destinations or fewer.`, 'error');
  savePrefs();
  const id = ++runId;
  els.go.disabled = true;
  try {
    // 1. Where is each stop?
    const entries = [];
    const missing = [];
    for (let i = 0; i < list.length; i++) {
      const text = list[i];
      const ov = overrides.get(text);
      if (ov) {
        entries.push({ text, cands: [ov], source: ov.moved ? 'moved' : 'link' });
        continue;
      }
      if (text === MY_LOC) {
        return setStatus("MapMe couldn't get your location. Allow location access for this site, or remove \"My location\".", 'error');
      }
      if (isLink(text)) {
        const stop = stopFromText(text);
        if (stop.error) return setStatus(`${text.length > 60 ? `${text.slice(0, 57)}…` : text}: ${LINK_HELP[stop.error]}`, 'error');
      }
      const ll = parseLatLon(text);
      if (ll) {
        entries.push({ text, cands: [{ ...ll, label: text }], source: 'coords' });
        continue;
      }
      const cands = await geocode(text, { onWait: () => setStatus(`Finding ${i + 1} of ${list.length}: ${text}`) });
      if (id !== runId) return;
      if (cands.length) entries.push({ text, cands, source: 'geocode' });
      else missing.push(text);
    }
    if (missing.length) {
      return setStatus(`Couldn't find: ${missing.join(' · ')}. Try adding the city and state or zip code.`, 'error');
    }

    // Ambiguous names: prefer matches near the rest of the trip. A stop that still lands far
    // from all the others gets one more lookup restricted to the trip's area.
    const fixedIdx = (e) => {
      const c = e.source === 'geocode' ? choices.get(e.text) : null;
      const i = c ? e.cands.findIndex((x) => sameSpot(x, c)) : -1;
      return i >= 0 ? i : null;
    };
    let picks = pickByProximity(entries.map((e) => e.cands), entries.map(fixedIdx));
    const chosen = entries.map((e, i) => e.cands[picks[i]]);
    for (const i of outliers(chosen)) {
      const e = entries[i];
      if (e.source !== 'geocode') continue;
      const near = await geocode(e.text, { viewbox: boundingBox(chosen.filter((_, j) => j !== i), 30000), onWait: () => setStatus(`Looking for "${e.text}" near your other stops…`) });
      if (id !== runId) return;
      e.cands = [...near, ...e.cands].filter((c, k, all) => all.findIndex((x) => sameSpot(x, c)) === k);
    }
    picks = pickByProximity(entries.map((e) => e.cands), entries.map(fixedIdx));
    const stops = entries.map((e, i) => {
      const c = e.cands[picks[i]];
      // auto: we chose something other than the geocoder's first answer, so flag it in the list.
      return { text: e.text, lat: c.lat, lon: c.lon, label: c.label, cands: e.cands, pick: picks[i], source: e.source, auto: e.source === 'geocode' && picks[i] !== 0 && fixedIdx(e) === null };
    });

    // 2. Travel times between every pair (cached).
    const key = orsKey();
    const matrix = await getMatrix(stops, key);
    if (id !== runId) return;

    // 3. Best order.
    const opts = solveOptions(starState, list);
    const { order } = solveRoute(matrix.durations, opts);
    current = { stops, matrix, order, roundTrip: !!opts.roundTrip, mode, line: null };
    if (reveal && phoneQuery.matches && els.panel.dataset.sheet === 'full') setSheet('half');
    renderResult();
    drawMap(reveal || viewIsAuto); // don't yank the map away if the user has moved it
    updateHash();
    if (reveal) {
      const scroller = els.panel.querySelector('.scroll');
      scroller.scrollTo({ top: els.result.offsetTop - scroller.offsetTop - 8, behavior: 'smooth' });
    }

    // 4. Road geometry for the map (cached).
    if (matrix.source === 'road') {
      const seq = order.map((i) => stops[i]);
      const line = await getLine(current.roundTrip ? [...seq, seq[0]] : seq, key);
      if (id !== runId) return;
      current.line = line;
      drawLine();
    }

    const notes = [];
    if (matrix.orsError) notes.push(`OpenRouteService didn't answer (${matrix.orsError}), so the free ${providerName(mode)} was used.`);
    if (matrix.source === 'straight') {
      const speed = els.units.value === 'mi' ? `${Math.round(MODE_SPEED_KMH[mode] / 1.609)} mph` : `${MODE_SPEED_KMH[mode]} km/h`;
      notes.push(`The routing server didn't answer (${matrix.error}), so times are straight-line estimates at ${speed}. Try again in a minute.`);
    } else if (matrix.patched) {
      notes.push('Some stops have no route between them; those legs are straight-line estimates.');
    }
    setStatus(notes.join(' '), notes.length ? 'warn' : '');
  } catch (err) {
    console.error(err);
    if (id === runId) setStatus(`Something went wrong: ${err.message}`, 'error');
  } finally {
    if (id === runId) els.go.disabled = false;
  }
}

// ---------- Drawing ----------
function drawLine() {
  if (!current) return;
  const { stops, order, roundTrip, line } = current;
  const seq = order.map((i) => stops[i]);
  const coords = line ? line.map(([lat, lon]) => [lon, lat]) : [...seq, ...(roundTrip ? [seq[0]] : [])].map((s) => [s.lon, s.lat]);
  setRouteData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
  // Mint line with a dark-green edge, so it reads on parks and pale streets alike.
  Object.assign(routeLook, { edge: cssVar('--route-edge', '#0f7a52'), line: cssVar('--accent', '#34d399'), dashed: !line });
  if (!map?.getLayer('route-line')) return;
  map.setPaintProperty('route-casing', 'line-color', routeLook.edge);
  map.setPaintProperty('route-line', 'line-color', routeLook.line);
  map.setPaintProperty('route-line', 'line-dasharray', line ? null : [1.5, 1.5]);
}

function drawMap(fit) {
  markers.forEach((m) => m?.remove());
  markers.length = 0;
  if (!map) return;
  const { stops, order, roundTrip } = current;
  order.forEach((idx, k) => {
    const s = stops[idx];
    const cls = k === 0 ? 'first' : k === order.length - 1 && !roundTrip ? 'last' : '';
    const dot = el('div', { className: `stop-icon ${cls}`, textContent: String(k + 1), title: `${k + 1}. ${s.text}` });
    const popup = new maplibregl.Popup({ offset: 18, maxWidth: '260px' }).setDOMContent(
      el('div', { className: 'pop' }, el('b', { textContent: `${k + 1}. ${s.text}` }), s.label && s.label !== s.text ? el('div', { textContent: s.label }) : null, el('div', { className: 'muted', textContent: 'Drag the pin to move this stop.' })),
    );
    const marker = new maplibregl.Marker({ element: dot, draggable: true }).setLngLat([s.lon, s.lat]).setPopup(popup).addTo(map);
    marker.on('dragend', () => {
      const { lat, lng } = marker.getLngLat();
      overrides.set(s.text, { lat, lon: lng, label: 'Moved on the map', moved: true });
      run();
    });
    markers[idx] = marker;
  });
  drawLine();
  spreadMarkers();
  if (fit) fitRoute(900);
}

/** Frame all the stops in the part of the map the panel doesn't cover. */
let viewIsAuto = true; // false once the user pans or zooms the map themselves
function fitRoute(duration = 600) {
  if (!map || !current) return;
  const bounds = new maplibregl.LngLatBounds();
  current.stops.forEach((s) => bounds.extend([s.lon, s.lat]));
  viewIsAuto = true;
  map.fitBounds(bounds, { padding: fitPadding(), maxZoom: 15, duration });
}

/**
 * Pins that land on (or almost on) each other are fanned out in a small ring, so a stop never looks
 * skipped. Worked out in screen pixels, so it is redone as you zoom.
 */
const PIN_GAP = 26; // px: pins closer than this overlap visibly (they are 30px wide)
function spreadMarkers() {
  if (!map || !current) return;
  const items = current.order.map((idx) => markers[idx]).filter(Boolean).map((m) => ({ m, p: map.project(m.getLngLat()), group: -1 }));
  let groups = 0;
  for (const a of items) {
    if (a.group >= 0) continue;
    a.group = groups;
    const queue = [a];
    while (queue.length) {
      const c = queue.pop();
      for (const b of items) {
        if (b.group < 0 && Math.hypot(b.p.x - c.p.x, b.p.y - c.p.y) < PIN_GAP) {
          b.group = groups;
          queue.push(b);
        }
      }
    }
    groups++;
  }
  for (let g = 0; g < groups; g++) {
    const members = items.filter((x) => x.group === g); // in route order, so numbers read left to right
    const n = members.length;
    if (n === 1) {
      members[0].m.setOffset([0, 0]);
      continue;
    }
    const cx = members.reduce((t, x) => t + x.p.x, 0) / n;
    const cy = members.reduce((t, x) => t + x.p.y, 0) / n;
    const r = n === 2 ? 15 : Math.max(17, 16 / Math.sin(Math.PI / n));
    members.forEach((x, k) => {
      const angle = Math.PI + (2 * Math.PI * k) / n; // first one on the left
      x.m.setOffset([Math.round(cx + r * Math.cos(angle) - x.p.x), Math.round(cy + r * Math.sin(angle) - x.p.y)]);
    });
  }
}

function renderResult() {
  const { stops, matrix, order, roundTrip } = current;
  const units = els.units.value;
  const dep = parseClock(els.depart.value);
  const sched = buildSchedule({ order, durations: matrix.durations, distances: matrix.distances, dwell: stops.map((s) => dwellFor(s.text)), roundTrip });
  const est = matrix.source === 'straight' ? ' (estimate)' : '';

  els.totaltime.textContent = formatDuration(sched.total) + est;
  setBrandSum(`${formatDuration(sched.total)}${est ? '*' : ''} · ${order.length} stops`);
  const sub = [`${formatDistance(sched.distance, units)} ${MODE_WORD[current.mode]}`];
  if (sched.dwell) sub.push(`incl. ${formatDuration(sched.dwell)} at stops`);
  if (dep !== null) sub.push(`${roundTrip ? 'back' : 'done'} by ${clock(dep, sched.total)}`);
  els.totalsub.textContent = sub.join(' · ');

  els.list.replaceChildren(
    ...sched.rows.map((r, k) => {
      const s = stops[r.stop];
      const isLast = !roundTrip && k === sched.rows.length - 1;
      const when = k === 0 ? (dep !== null ? clock(dep, 0) : 'Start') : dep !== null ? clock(dep, r.arrive) : `+${formatDuration(r.arrive)}`;
      const summary = el(
        'summary',
        {},
        el('span', { className: 'num', textContent: r.back ? '↺' : String(k + 1) }),
        el('span', { className: 'name', textContent: r.back ? `Back to ${s.text}` : s.text, title: s.text }),
        s.auto && !r.back ? el('span', { className: 'flag', textContent: 'check', title: 'Several places match this name' }) : null,
        el('span', { className: 'when', textContent: when }),
      );
      const more = el('div', { className: 'more' });
      if (k > 0) {
        let leg = `${formatDuration(r.travel)} · ${formatDistance(r.distance, units)} from the previous stop`;
        if (dep !== null) leg += ` · arrive ${clock(dep, r.arrive)}`;
        if (r.leave > r.arrive) leg += dep !== null ? `, leave ${clock(dep, r.leave)}` : `, stay ${formatDuration(r.leave - r.arrive)}`;
        more.append(el('span', { textContent: leg }));
      }
      if (!r.back) {
        if (s.label && s.label !== s.text) more.append(el('span', { className: 'label', textContent: s.label }));
        if (s.source === 'geocode' && s.cands.length > 1) {
          const sel = el('select');
          sel.setAttribute('aria-label', `Which place is "${s.text}"?`);
          s.cands.forEach((c, i) => sel.append(el('option', { value: String(i), textContent: c.label, selected: i === s.pick })));
          sel.addEventListener('change', () => {
            choices.set(s.text, s.cands[Number(sel.value)]);
            run();
          });
          more.append(el('span', { textContent: s.auto ? 'Several places match; we picked the one nearest your other stops:' : 'Other places with this name:' }), sel);
        }
        if (s.source === 'moved') {
          const undo = el('button', { type: 'button', className: 'linkish', textContent: 'Undo pin move' });
          undo.addEventListener('click', () => {
            overrides.delete(s.text);
            run();
          });
          more.append(el('span', {}, undo));
        }
        if (k > 0) {
          const stay = el('input', { type: 'number', min: '0', max: '1440', step: '5', inputMode: 'numeric', placeholder: String(globalDwell()), value: dwellByText.has(s.text) ? String(dwellByText.get(s.text)) : '' });
          stay.setAttribute('aria-label', `Minutes at ${s.text}`);
          stay.addEventListener('change', () => {
            if (stay.value === '') dwellByText.delete(s.text);
            else dwellByText.set(s.text, Math.max(0, Number(stay.value) || 0));
            renderResult();
            updateHash();
          });
          more.append(el('label', {}, 'Stay ', stay, ' min'));
        }
      }
      const item = el('details', {}, summary, more.childNodes.length ? more : null);
      item.addEventListener('toggle', () => {
        const m = markers[r.stop];
        if (!item.open || !map || !m) return;
        map.easeTo({ center: m.getLngLat(), padding: fitPadding(), duration: 600 });
        if (!m.getPopup().isOpen()) m.togglePopup();
      });
      return el('li', { className: k === 0 ? 'first' : r.back || isLast ? 'last' : '' }, item);
    }),
  );

  // Hand-off and sharing.
  const seq = order.map((i) => stops[i]);
  const links = googleMapsLinks(seq, { roundTrip, travelmode: GMAPS_MODE[current.mode] });
  const actions = links.map((href, i) =>
    el('a', { className: 'button', href, target: '_blank', rel: 'noopener', textContent: links.length > 1 ? `Open part ${i + 1} in Google Maps` : 'Open in Google Maps' }),
  );
  const shareBtn = el('button', { type: 'button', className: 'secondary', textContent: 'Share trip' });
  shareBtn.addEventListener('click', async () => {
    if (navigator.share && phoneQuery.matches) {
      try {
        await navigator.share({ title: 'My MapMe trip', url: location.href });
        return;
      } catch {
        /* cancelled: fall through to copying */
      }
    }
    copyText(shareBtn, location.href, 'Share trip', 'Link copied');
  });
  const copyBtn = el('button', { type: 'button', className: 'secondary', textContent: 'Copy Maps link' });
  copyBtn.addEventListener('click', () => copyText(copyBtn, links.join('\n'), 'Copy Maps link', 'Copied'));
  actions.push(shareBtn, copyBtn);
  if (links.length > 1) actions.push(el('p', { className: 'hint', textContent: 'Google Maps takes up to 10 stops per link, so the route is split into parts.' }));
  els.actions.replaceChildren(...actions);
  els.result.hidden = false;
}

/** Trip total next to the "Destinations" title: still visible when the phone sheet is slid down. */
function setBrandSum(text) {
  $('brandsum').textContent = text;
}

async function copyText(button, text, label, done) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = done;
  } catch {
    button.textContent = 'Copy failed';
  }
  setTimeout(() => (button.textContent = label), 2000);
}

// ---------- Events ----------
els.go.addEventListener('click', () => run({ reveal: true }));
els.example.addEventListener('click', () => {
  setRows(EXAMPLE);
  run({ reveal: true });
});
els.pastetoggle.addEventListener('click', () => {
  els.pastebox.hidden = !els.pastebox.hidden;
  if (!els.pastebox.hidden) els.pastearea.focus();
});
els.pasteadd.addEventListener('click', () => {
  addStops(els.pastearea.value.split(/\r?\n/));
  els.pastearea.value = '';
  els.pastebox.hidden = true;
});
els.pastecancel.addEventListener('click', () => {
  els.pastearea.value = '';
  els.pastebox.hidden = true;
});
els.clearall.addEventListener('click', () => {
  current = null;
  setRows([]);
  markers.forEach((m) => m?.remove());
  markers.length = 0;
  setRouteData(EMPTY);
  setBrandSum('');
  els.result.hidden = true;
  setStatus('');
  history.replaceState(null, '', location.pathname);
  els.search.focus();
});
modeButtons.forEach((b, i) => {
  b.addEventListener('click', () => {
    if (mode === b.dataset.mode) return;
    setMode(b.dataset.mode);
    savePrefs();
    if (current) run();
  });
  b.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = modeButtons[(i + step + modeButtons.length) % modeButtons.length];
    next.focus();
    next.click();
  });
});
for (const input of [els.depart, els.dwell, els.units]) {
  input.addEventListener('change', () => {
    updateOptSummary();
    savePrefs();
    if (current) {
      renderResult();
      updateHash();
    }
  });
}
els.orskey.addEventListener('change', () => {
  try {
    if (orsKey()) storage?.setItem(ORS_KEY, orsKey());
    else storage?.removeItem(ORS_KEY);
  } catch {
    /* storage unavailable */
  }
  if (current) run();
});
const settingsBtn = $('settingsbtn');
const settingsBox = $('settings');
function showSettings(open) {
  settingsBox.hidden = !open;
  settingsBtn.setAttribute('aria-expanded', String(open));
  if (open) {
    if (phoneQuery.matches && els.panel.dataset.sheet === 'mini') setSheet('half');
    settingsBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    els.units.focus({ preventScroll: true });
  }
}
settingsBtn.addEventListener('click', () => showSettings(settingsBox.hidden));
$('settingsclose').addEventListener('click', () => {
  showSettings(false);
  settingsBtn.focus();
});
settingsBox.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    showSettings(false);
    settingsBtn.focus();
  }
});
els.clearcache.addEventListener('click', () => {
  Object.keys(storage || {})
    .filter((k) => k.startsWith('mapme:geo:') || k.startsWith('mapme:route:'))
    .forEach((k) => storage.removeItem(k));
  els.clearcache.textContent = 'Forgotten';
});
darkQuery.addEventListener('change', () => setMapStyle(mapStyle));
phoneQuery.addEventListener('change', () => {
  placeControls();
  if (phoneQuery.matches) setSheet(current ? 'half' : 'full');
  else els.panel.style.removeProperty('--sheet-h');
});

// ---------- Shared from other apps ----------
// Android (installed app): the Share menu opens MapMe with ?title=&text=&url= (see manifest.webmanifest).
// iPhone: websites can't join the Share menu, so an Apple Shortcut opens the same address (see Settings),
// or the Paste button reads what you copied.
function takeShareParams() {
  const q = new URLSearchParams(location.search);
  if (!['title', 'text', 'url'].some((k) => q.has(k))) return null;
  history.replaceState(null, '', location.pathname + location.hash);
  return { title: q.get('title') || '', text: q.get('text') || '', url: q.get('url') || '' };
}
const addedMessage = (text, from = '') =>
  `Added "${text}"${from}.${texts().length >= 2 ? ' Tap Map It! when your stops are ready.' : ' Add another stop, then tap Map It!'}`;
/** Turn a share (or the clipboard) into a stop. Resolves to the message to show. */
async function addFromShared({ title = '', text = '', url = '' }) {
  if (phoneQuery.matches && els.panel.dataset.sheet === 'mini') setSheet('half');
  const place = parseShared({ title, text, url });
  if (place) {
    if (place.lat !== undefined) overrides.set(place.text, { lat: place.lat, lon: place.lon, label: place.text, moved: false });
    addStops([place.text]);
    return { kind: '', message: addedMessage(place.text) };
  }
  const all = [title, text, url].join('\n');
  const social = socialSource(all);
  if (social === 'tiktok') {
    // TikTok shares carry only the video link; its caption often names the place ("📍 Joe's Pizza, NYC").
    setStatus('Reading the TikTok caption…');
    const link = /https?:\/\/[^\s]*tiktok\.com\/[^\s]*/i.exec(all)?.[0];
    const caption = link ? await tiktokCaption(link) : null;
    const named = caption ? placeFromCaption(caption) : null;
    if (named) {
      addStops([named]);
      return { kind: '', message: addedMessage(named, ' from the TikTok caption') + ' Check the place after mapping.' };
    }
    return { kind: 'warn', message: "TikTok doesn't share a video's location with other apps, and this caption doesn't name a place. Tap the location tag in TikTok, copy the place's name, and search for it here." };
  }
  if (social === 'instagram') {
    return { kind: 'warn', message: "Instagram doesn't share locations with other apps. Tap the location in the post, copy the place's name, and search for it here." };
  }
  return { kind: 'warn', message: "That didn't include a place MapMe can read. Copy the place's address or a map link and paste it here." };
}
els.pasteclip.addEventListener('click', async () => {
  let clip = '';
  try {
    clip = await navigator.clipboard.readText();
  } catch {
    return setStatus("This browser didn't let MapMe read what you copied. Tap the search box, then Paste.", 'warn');
  }
  if (!clip.trim()) return setStatus('Nothing is copied yet. Copy a place, an address or a map link first.', 'warn');
  const r = await addFromShared({ text: clip });
  setStatus(r.message, r.kind);
});

$('shortcuturl').textContent = `${location.origin}${location.pathname}?text=`;

// ---------- Your location: the trip starts where you are ----------
let meMarker = null;
function locateMe({ addStop }) {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      myPosition = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      overrides.set(MY_LOC, { ...myPosition, label: 'Your location', moved: false });
      if (addStop && !texts().includes(MY_LOC)) addStops([MY_LOC], { atTop: true });
      if (addStop && !starState.stars.length && texts().includes(MY_LOC)) {
        starState = toggleStar(starState, MY_LOC);
        rowsChanged();
      }
      if (map) {
        meMarker ??= new maplibregl.Marker({ element: el('div', { className: 'me-dot', title: 'You are here' }) });
        meMarker.setLngLat([myPosition.lon, myPosition.lat]).addTo(map);
        if (!current) map.easeTo({ center: [myPosition.lon, myPosition.lat], zoom: 12, duration: 900 });
      }
    },
    () => {
      /* no permission or no fix: carry on without it */
    },
    { enableHighAccuracy: false, timeout: 15000, maximumAge: 5 * 60e3 },
  );
}
els.uselocation.addEventListener('change', () => {
  savePrefs();
  if (els.uselocation.checked) locateMe({ addStop: true });
});

// Installable app: a service worker (offline start page) and an "Install app" button where browsers offer one.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker not registered', err));
}
let installPrompt = null;
const installBtn = $('installbtn');
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  installBtn.hidden = false;
});
installBtn.addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => null);
  installPrompt = null;
  installBtn.hidden = true;
});
addEventListener('appinstalled', () => (installBtn.hidden = true));

// ---------- Start-up ----------
(async function init() {
  let saved = '';
  let savedStars = emptyStars();
  try {
    applyOptions(JSON.parse(storage?.getItem(PREFS_KEY) || '{}'));
    els.orskey.value = storage?.getItem(ORS_KEY) || '';
    saved = storage?.getItem(TEXT_KEY) || '';
    const st = JSON.parse(storage?.getItem(STARS_KEY) || 'null');
    if (st && Array.isArray(st.stars)) savedStars = { stars: st.stars.filter((t) => typeof t === 'string').slice(0, 2), loop: !!st.loop };
  } catch {
    /* storage unavailable or corrupt */
  }
  initSheet();
  const shared = location.hash.length > 1 ? decodeState(location.hash) : null;
  const sharedTrip = !!(shared && shared.stops.length);
  if (sharedTrip) {
    applyOptions(shared);
    if (shared.dwell === null) els.dwell.value = '0';
    for (const s of shared.stops) {
      if (s.lat !== null) overrides.set(s.text, { lat: s.lat, lon: s.lon, label: s.text, moved: false });
      if (s.dwell !== null) dwellByText.set(s.text, s.dwell);
    }
    const list = shared.stops.map((s) => s.text);
    setRows(list, fromShape(shared.shape || 'start', list));
    if (phoneQuery.matches) setSheet('half');
  } else {
    setRows(saved ? saved.split('\n') : [], savedStars);
    if (phoneQuery.matches) setSheet('full');
  }
  const incoming = takeShareParams();
  updateOptSummary();
  await initMap();
  // Start from where you are (asks once; a shared trip is someone else's, so it's left alone).
  if (!sharedTrip && els.uselocation.checked) locateMe({ addStop: true });
  if (incoming) {
    const r = await addFromShared(incoming);
    setStatus(r.message, r.kind);
  }
  if (sharedTrip) {
    if (map && !map.isStyleLoaded()) await new Promise((r) => map.once('load', r));
    run({ reveal: true });
  }
})();

mountFeedback();
