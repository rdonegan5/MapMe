// UI: stops, options, geocoding, travel times, solving, map, results, sharing.
/* global L */
import { solveRoute } from './solver.js';
import { geocode, travelMatrix, routeLine, providerName } from './api.js';
import { parseLatLon, googleMapsLinks, formatDuration, formatDistance, pickByProximity, outliers, boundingBox, MODE_SPEED_KMH } from './geo.js';
import { buildSchedule, parseClock, formatClock } from './schedule.js';
import { encodeState, decodeState } from './share.js';

const MAX_STOPS = 40; // be gentle with the shared free services
const TEXT_KEY = 'mapme:last-input';
const PREFS_KEY = 'mapme:prefs:v1';
const ORS_KEY = 'mapme:orskey';
const MODE_WORD = { car: 'driving', bike: 'cycling', foot: 'walking' };
const GMAPS_MODE = { car: 'driving', bike: 'bicycling', foot: 'walking' };
const SHAPE_WORD = { start: 'From the first stop', startEnd: 'First to last stop', loop: 'Round trip', free: 'Any start and end' };

const $ = (id) => document.getElementById(id);
const els = Object.fromEntries(
  ['panel', 'grip', 'rows', 'pastetoggle', 'clearall', 'pastebox', 'pastearea', 'pasteadd', 'pastecancel', 'tripopts', 'optsummary', 'depart', 'dwell', 'go', 'example', 'status', 'result', 'totaltime', 'totalsub', 'list', 'actions', 'units', 'orskey', 'clearcache'].map((id) => [id, $(id)]),
);
const modeButtons = [...document.querySelectorAll('.modes button')];
const shapeInputs = [...document.querySelectorAll('input[name="shape"]')];
const phoneQuery = matchMedia('(max-width: 760px)');
const darkQuery = matchMedia('(prefers-color-scheme: dark)');

const hour12 = (() => {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 !== false;
  } catch {
    return true;
  }
})();

// ---------- State ----------
let mode = 'car';
let mapStyle = 'simple';
const overrides = new Map(); // stop text → {lat, lon, label, moved}: pins dragged on the map or loaded from a share link
const choices = new Map(); // stop text → the geocoder match the user picked ({lat, lon, label})
const dwellByText = new Map(); // stop text → minutes spent there (overrides the global value)
let current = null; // last solved route
let matrixMemo = { key: '', value: null };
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
const shape = () => shapeInputs.find((i) => i.checked)?.value || 'start';
const setShape = (v) => shapeInputs.forEach((i) => (i.checked = i.value === v));
const orsKey = () => els.orskey.value.trim();
const globalDwell = () => Math.max(0, Number(els.dwell.value) || 0);
const dwellFor = (text) => dwellByText.get(text) ?? globalDwell();
const clock = (dep, s) => formatClock(dep, s, { hour12 });
const sameSpot = (a, b) => Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lon - b.lon) < 1e-5;
const accentColor = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#1aa58c';

function shapeOptions(n) {
  switch (shape()) {
    case 'startEnd':
      return { start: 0, end: n - 1 };
    case 'loop':
      return { start: 0, roundTrip: true };
    case 'free':
      return {};
    default:
      return { start: 0 };
  }
}

// ---------- Map ----------
const map = L.map('map', { zoomControl: false, attributionControl: false }).setView([39.5, -98.35], 4);
L.control.zoom({ position: 'topright' }).addTo(map);
let attribution = null;
let tiles = null;
function placeAttribution() {
  if (attribution) attribution.remove();
  attribution = L.control.attribution({ position: phoneQuery.matches ? 'topleft' : 'bottomright' }).addTo(map);
  map.attributionControl = attribution; // the MapLibre adapter writes its credits here
  if (tiles) attribution.addAttribution(tiles.getAttribution());
}
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const OFM_ATTR = '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/">OpenMapTiles</a>, data ' + OSM_ATTR;

// The simple map is OpenFreeMap vector tiles (free, no key) drawn by MapLibre, loaded only when needed.
const MAPLIBRE_FILES = [
  ['css', 'https://unpkg.com/maplibre-gl@5.24.2/dist/maplibre-gl.css', 'sha384-uTttxo/aOKbdE5RlD/SPzSDoDmNvGlUYPjONi2MN/b7c9HPSvW07OIuyP7uL6jxK'],
  ['js', 'https://unpkg.com/maplibre-gl@5.24.2/dist/maplibre-gl.js', 'sha384-X6kbdejl82fAIaiA17OIV7LfhWyT6rQvwuUjE6h1+vcrMM+DMjVkzy6lgHDrNksF'],
  ['js', 'https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.1.4/leaflet-maplibre-gl.js', 'sha384-tXYNKOHx4T02jMP7YYCtBxPIv1B5gaA5mcVPBzqMp6d7VzWzxJgI2aWF/nJLrQdS'],
];
let mapLibreLoading = null;
function loadMapLibre() {
  if (L.maplibreGL) return Promise.resolve(true);
  const webgl = (() => {
    try {
      const c = document.createElement('canvas');
      return !!(c.getContext('webgl2') || c.getContext('webgl'));
    } catch {
      return false;
    }
  })();
  if (!webgl) return Promise.resolve(false);
  mapLibreLoading ??= (async () => {
    for (const [kind, src, integrity] of MAPLIBRE_FILES) {
      await new Promise((resolve, reject) => {
        const node = kind === 'css' ? el('link', { rel: 'stylesheet', href: src }) : el('script', { src });
        node.integrity = integrity;
        node.crossOrigin = 'anonymous';
        node.onload = resolve;
        node.onerror = reject;
        document.head.append(node);
      });
    }
    return !!L.maplibreGL;
  })().catch((err) => {
    console.warn('MapLibre failed to load; using raster tiles', err);
    return false;
  });
  return mapLibreLoading;
}

let tilesToken = 0;
async function setTiles() {
  const token = ++tilesToken;
  styleButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.style === mapStyle)));
  let next;
  if (mapStyle === 'simple' && (await loadMapLibre())) {
    if (token !== tilesToken) return;
    next = L.maplibreGL({
      style: `https://tiles.openfreemap.org/styles/${darkQuery.matches ? 'dark' : 'positron'}`,
      attributionControl: { customAttribution: OFM_ATTR },
    });
  } else {
    // Detailed OSM, or a softened version of it when the simple map can't load.
    next = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      className: mapStyle === 'simple' ? 'osm-tiles osm-soft' : 'osm-tiles',
      attribution: OSM_ATTR,
    });
  }
  if (token !== tilesToken) return;
  if (tiles) tiles.remove();
  tiles = next;
  tiles.addTo(map);
  tiles.bringToBack?.();
  placeAttribution();
  if (tiles.getMaplibreMap && !darkQuery.matches) {
    const ml = tiles.getMaplibreMap();
    if (ml.isStyleLoaded()) tintPositron(ml);
    else ml.once('style.load', () => tintPositron(ml));
  }
}

// Positron is all grey; a light tint (Google-like) makes water, parks and big roads easy to tell apart.
const POSITRON_TINT = [
  ['background', 'background-color', '#f6f6f3'],
  ['park', 'fill-color', '#dcefd6'],
  ['landcover_wood', 'fill-color', '#d6ebcf'],
  ['water', 'fill-color', '#b8d8ec'],
  ['waterway', 'line-color', '#b8d8ec'],
  ['highway_motorway_inner', 'line-color', '#f8e3a3'],
  ['highway_motorway_bridge_inner', 'line-color', '#f8e3a3'],
  ['highway_motorway_casing', 'line-color', '#e6cf8f'],
];
function tintPositron(ml) {
  for (const [id, prop, color] of POSITRON_TINT) {
    try {
      if (ml.getLayer(id)) ml.setPaintProperty(id, prop, color);
    } catch {
      /* style changed upstream: skip */
    }
  }
}
const styleButtons = [];
const StyleToggle = L.Control.extend({
  options: { position: 'topright' },
  onAdd() {
    const box = L.DomUtil.create('div', 'leaflet-bar style-toggle');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Map detail');
    for (const [style, label] of [['simple', 'Simple'], ['detailed', 'Detailed']]) {
      const b = el('button', { type: 'button', textContent: label, title: `${label} map` });
      b.dataset.style = style;
      b.addEventListener('click', () => {
        mapStyle = style;
        setTiles();
        savePrefs();
      });
      styleButtons.push(b);
      box.append(b);
    }
    L.DomEvent.disableClickPropagation(box);
    return box;
  },
});
new StyleToggle().addTo(map);
const markerLayer = L.layerGroup().addTo(map);
const lineLayer = L.layerGroup().addTo(map);

/** Room the panel takes up, so routes aren't hidden under it. */
function fitPadding() {
  if (phoneQuery.matches) return { paddingTopLeft: [24, 48], paddingBottomRight: [24, els.panel.offsetHeight + 16] };
  return { paddingTopLeft: [els.panel.offsetWidth + 40, 30], paddingBottomRight: [60, 30] };
}

// ---------- Bottom sheet (phones) ----------
const SHEET = {
  peek: () => 150,
  half: () => Math.round(innerHeight * 0.5),
  full: () => innerHeight - 56,
};
function setSheet(state) {
  els.panel.dataset.sheet = state;
  els.panel.style.setProperty('--sheet-h', `${SHEET[state]()}px`);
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
    const h = Math.min(SHEET.full(), Math.max(SHEET.peek(), startH + dy));
    els.panel.style.setProperty('--sheet-h', `${h}px`);
  };
  const up = () => {
    if (!els.panel.classList.contains('dragging')) return;
    els.panel.classList.remove('dragging');
    const h = els.panel.offsetHeight;
    if (!moved) {
      // A tap steps through the sizes.
      const next = { peek: 'half', half: 'full', full: 'peek' }[els.panel.dataset.sheet] || 'half';
      return setSheet(next);
    }
    const nearest = Object.keys(SHEET).reduce((a, b) => (Math.abs(SHEET[b]() - h) < Math.abs(SHEET[a]() - h) ? b : a));
    setSheet(nearest);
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
      setSheet({ peek: 'half', half: 'full', full: 'peek' }[els.panel.dataset.sheet] || 'half');
    }
  });
  addEventListener('resize', () => phoneQuery.matches && setSheet(els.panel.dataset.sheet || 'half'));
}

// ---------- Stop rows ----------
function rowInputs() {
  return [...els.rows.querySelectorAll('input')];
}
function texts() {
  return rowInputs().map((i) => i.value.trim()).filter(Boolean);
}
function makeRow(text = '') {
  const input = el('input', { type: 'text', value: text, placeholder: 'Add a stop', autocomplete: 'off', spellcheck: false, enterKeyHint: 'next' });
  input.setAttribute('aria-label', 'Stop');
  const remove = el('button', { type: 'button', className: 'remove', textContent: '×', title: 'Remove this stop' });
  remove.setAttribute('aria-label', 'Remove this stop');
  const li = el('li', { className: text ? '' : 'new' }, el('span', { className: 'badge', ariaHidden: 'true' }), input, remove);
  remove.addEventListener('click', () => {
    const next = li.nextElementSibling?.querySelector('input');
    li.remove();
    ensureTrailingRow();
    rowsChanged();
    next?.focus();
  });
  input.addEventListener('input', () => {
    li.classList.toggle('new', !input.value.trim());
    ensureTrailingRow();
    rowsChanged();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) return run();
      const next = li.nextElementSibling?.querySelector('input');
      if (next) next.focus();
      else run();
    }
  });
  input.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text') || '';
    if (!text.includes('\n')) return;
    e.preventDefault();
    insertLines(text.split(/\r?\n/), li);
  });
  return li;
}
function ensureTrailingRow() {
  const last = els.rows.lastElementChild;
  if (!last || last.querySelector('input').value.trim()) els.rows.append(makeRow());
  // Only one empty row at the end.
  const rows = [...els.rows.children];
  for (let i = rows.length - 2; i >= 0; i--) {
    if (!rows[i].querySelector('input').value.trim() && !rows[i + 1].querySelector('input').value.trim() && document.activeElement !== rows[i].querySelector('input')) rows[i].remove();
  }
}
function setRows(list) {
  els.rows.replaceChildren(...list.map((t) => makeRow(t)));
  ensureTrailingRow();
  rowsChanged();
}
function insertLines(lines, atRow) {
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  if (!clean.length) return;
  const input = atRow?.querySelector('input');
  if (input && !input.value.trim()) {
    input.value = clean.shift();
    atRow.classList.remove('new');
  }
  let after = atRow;
  for (const t of clean) {
    const row = makeRow(t);
    if (after) after.after(row);
    else els.rows.append(row);
    after = row;
  }
  ensureTrailingRow();
  rowsChanged();
}
/** Badges: hollow rings before solving (green/red ring for a fixed start/end), route numbers after. */
function updateBadges() {
  const filled = [...els.rows.children].filter((li) => li.querySelector('input').value.trim());
  const sameAsSolved = current && filled.length === current.stops.length && filled.every((li, i) => li.querySelector('input').value.trim() === current.stops[i].text);
  const s = shape();
  filled.forEach((li, i) => {
    const badge = li.querySelector('.badge');
    const isStart = s !== 'free' && i === 0;
    const isEnd = s === 'startEnd' && i === filled.length - 1 && filled.length > 1;
    badge.className = `badge${isStart ? ' start' : ''}${isEnd ? ' end' : ''}`;
    badge.textContent = '';
    if (sameAsSolved) {
      const pos = current.order.indexOf(i);
      badge.classList.add('numbered');
      if (pos === current.order.length - 1 && !current.roundTrip) badge.classList.add('end');
      if (pos === 0) badge.classList.add('start');
      badge.textContent = String(pos + 1);
    }
    badge.title = isStart ? 'Start' : isEnd ? 'End' : '';
  });
  const empty = els.rows.lastElementChild?.querySelector('.badge');
  if (empty) {
    empty.className = 'badge';
    empty.textContent = '';
  }
}
function rowsChanged() {
  updateBadges();
  try {
    localStorage.setItem(TEXT_KEY, texts().join('\n'));
  } catch {
    /* storage disabled */
  }
}

// ---------- Options ----------
function setMode(m) {
  mode = m;
  modeButtons.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === m)));
}
function updateOptSummary() {
  const parts = [SHAPE_WORD[shape()]];
  const dep = parseClock(els.depart.value);
  if (dep !== null) parts.push(`leave ${clock(dep, 0)}`);
  if (globalDwell()) parts.push(`${globalDwell()} min per stop`);
  els.optsummary.textContent = parts.join(' · ');
}
function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ mode, units: els.units.value, dwell: els.dwell.value, shape: shape(), mapStyle }));
  } catch {
    /* storage disabled */
  }
}
function applyOptions(o) {
  if (o.mode && MODE_WORD[o.mode]) setMode(o.mode);
  if (o.units) els.units.value = o.units;
  if (o.dwell != null && o.dwell !== '') els.dwell.value = o.dwell;
  if (o.shape) setShape(o.shape);
  if (o.depart) els.depart.value = o.depart;
  if (o.mapStyle === 'simple' || o.mapStyle === 'detailed') mapStyle = o.mapStyle;
}
function updateHash() {
  if (!current) return;
  const state = {
    stops: current.stops.map((s) => ({ text: s.text, lat: s.lat, lon: s.lon, dwell: dwellByText.get(s.text) ?? null })),
    shape: shape(),
    mode,
    units: els.units.value,
    depart: els.depart.value || null,
    dwell: globalDwell() || null,
  };
  history.replaceState(null, '', `#${encodeState(state)}`);
}

// ---------- Main flow ----------
async function run() {
  const list = texts();
  if (list.length < 2) return setStatus('Add at least two stops.', 'error');
  if (list.length > MAX_STOPS) return setStatus(`Please keep it to ${MAX_STOPS} stops or fewer.`, 'error');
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
      const ll = parseLatLon(text);
      if (ll) {
        entries.push({ text, cands: [{ ...ll, label: text }], source: 'coords' });
        continue;
      }
      setStatus(`Finding stop ${i + 1} of ${list.length}: ${text}`);
      const cands = await geocode(text);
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
      setStatus(`Looking for "${e.text}" near your other stops…`);
      const near = await geocode(e.text, { viewbox: boundingBox(chosen.filter((_, j) => j !== i), 30000) });
      if (id !== runId) return;
      e.cands = [...near, ...e.cands].filter((c, k, all) => all.findIndex((x) => sameSpot(x, c)) === k);
    }
    picks = pickByProximity(entries.map((e) => e.cands), entries.map(fixedIdx));
    const stops = entries.map((e, i) => {
      const c = e.cands[picks[i]];
      // auto: we chose something other than the geocoder's first answer, so flag it in the list.
      return { text: e.text, lat: c.lat, lon: c.lon, label: c.label, cands: e.cands, pick: picks[i], source: e.source, auto: e.source === 'geocode' && picks[i] !== 0 && fixedIdx(e) === null };
    });

    // 2. Travel times between every pair.
    const key = orsKey();
    const mkey = `${mode}|${key ? 'ors' : 'free'}|${stops.map((s) => `${s.lat.toFixed(6)},${s.lon.toFixed(6)}`).join(';')}`;
    let matrix;
    if (matrixMemo.key === mkey) {
      matrix = matrixMemo.value;
    } else {
      setStatus(`Getting ${MODE_WORD[mode]} times…`);
      matrix = await travelMatrix(stops, mode, key);
      if (id !== runId) return;
      if (matrix.source === 'road' && !matrix.orsError) matrixMemo = { key: mkey, value: matrix };
    }

    // 3. Best order.
    const opts = shapeOptions(stops.length);
    const { order } = solveRoute(matrix.durations, opts);
    current = { stops, matrix, order, roundTrip: !!opts.roundTrip, mode, line: null };
    if (phoneQuery.matches && els.panel.dataset.sheet === 'full') setSheet('half');
    drawMap(true);
    renderResult();
    const scroller = els.panel.querySelector('.scroll');
    scroller.scrollTo({ top: els.result.offsetTop - scroller.offsetTop - 8, behavior: 'smooth' });
    updateBadges();
    updateHash();

    // 4. Road geometry for the map.
    if (matrix.source === 'road') {
      setStatus('Drawing the route…');
      const seq = order.map((i) => stops[i]);
      const line = await routeLine(current.roundTrip ? [...seq, seq[0]] : seq, mode, key);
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
  lineLayer.clearLayers();
  const { stops, order, roundTrip, line } = current;
  const seq = order.map((i) => stops[i]);
  const path = line || [...seq, ...(roundTrip ? [seq[0]] : [])].map((s) => [s.lat, s.lon]);
  L.polyline(path, { color: darkQuery.matches ? '#0f1315' : '#ffffff', weight: 9, opacity: 0.7 }).addTo(lineLayer);
  L.polyline(path, { color: accentColor(), weight: 5, opacity: 0.95, dashArray: line ? null : '8 8' }).addTo(lineLayer);
}

function drawMap(fit) {
  markerLayer.clearLayers();
  markers.length = 0;
  const { stops, order, roundTrip } = current;
  order.forEach((idx, k) => {
    const s = stops[idx];
    const cls = k === 0 ? 'first' : k === order.length - 1 && !roundTrip ? 'last' : '';
    const icon = L.divIcon({ className: `stop-icon ${cls}`, html: String(k + 1), iconSize: [28, 28] });
    const marker = L.marker([s.lat, s.lon], { icon, title: `${k + 1}. ${s.text}`, draggable: true, autoPan: true, zIndexOffset: 1000 - k });
    marker.bindPopup(el('div', {}, el('b', { textContent: `${k + 1}. ${s.text}` }), el('br'), el('small', { textContent: s.label || '' }), el('br'), el('small', { className: 'muted', textContent: 'Drag the pin to move this stop.' })));
    marker.on('dragend', () => {
      const { lat, lng } = marker.getLatLng();
      overrides.set(s.text, { lat, lon: lng, label: 'Moved on the map', moved: true });
      run();
    });
    marker.addTo(markerLayer);
    markers[idx] = marker;
  });
  drawLine();
  if (fit) map.fitBounds(L.latLngBounds(stops.map((s) => [s.lat, s.lon])), { ...fitPadding(), maxZoom: 16 });
}

function renderResult() {
  const { stops, matrix, order, roundTrip } = current;
  const units = els.units.value;
  const dep = parseClock(els.depart.value);
  const sched = buildSchedule({ order, durations: matrix.durations, distances: matrix.distances, dwell: stops.map((s) => dwellFor(s.text)), roundTrip });
  const est = matrix.source === 'straight' ? ' (estimate)' : '';

  els.totaltime.textContent = formatDuration(sched.total) + est;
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
        if (!item.open) return;
        const m = markers[r.stop];
        if (m) {
          map.panTo(m.getLatLng());
          m.openPopup();
        }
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
els.go.addEventListener('click', run);
els.example.addEventListener('click', () => {
  setRows(EXAMPLE);
  run();
});
els.pastetoggle.addEventListener('click', () => {
  els.pastebox.hidden = !els.pastebox.hidden;
  if (!els.pastebox.hidden) els.pastearea.focus();
});
els.pasteadd.addEventListener('click', () => {
  const filled = [...els.rows.children].filter((li) => li.querySelector('input').value.trim());
  insertLines(els.pastearea.value.split(/\r?\n/), filled.at(-1) || null);
  els.pastearea.value = '';
  els.pastebox.hidden = true;
});
els.pastecancel.addEventListener('click', () => {
  els.pastearea.value = '';
  els.pastebox.hidden = true;
});
els.clearall.addEventListener('click', () => {
  setRows([]);
  current = null;
  markerLayer.clearLayers();
  lineLayer.clearLayers();
  els.result.hidden = true;
  setStatus('');
  history.replaceState(null, '', location.pathname);
  els.rows.querySelector('input')?.focus();
});
modeButtons.forEach((b) =>
  b.addEventListener('click', () => {
    if (mode === b.dataset.mode) return;
    setMode(b.dataset.mode);
    savePrefs();
    if (current) run();
  }),
);
modeButtons.forEach((b, i) =>
  b.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = modeButtons[(i + step + modeButtons.length) % modeButtons.length];
    next.focus();
    next.click();
  }),
);
shapeInputs.forEach((r) =>
  r.addEventListener('change', () => {
    updateOptSummary();
    updateBadges();
    savePrefs();
    if (current) run();
  }),
);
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
    if (orsKey()) localStorage.setItem(ORS_KEY, orsKey());
    else localStorage.removeItem(ORS_KEY);
  } catch {
    /* storage disabled */
  }
  if (current) run();
});
els.clearcache.addEventListener('click', () => {
  Object.keys(localStorage)
    .filter((k) => k.startsWith('mapme:geo:'))
    .forEach((k) => localStorage.removeItem(k));
  els.clearcache.textContent = 'Forgotten';
});
darkQuery.addEventListener('change', () => {
  setTiles();
  if (current) drawLine();
});
phoneQuery.addEventListener('change', () => {
  placeAttribution();
  if (phoneQuery.matches) setSheet(current ? 'half' : 'full');
  else els.panel.style.removeProperty('--sheet-h');
});

// ---------- Start-up ----------
(function init() {
  let saved = '';
  try {
    applyOptions(JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'));
    els.orskey.value = localStorage.getItem(ORS_KEY) || '';
    saved = localStorage.getItem(TEXT_KEY) || '';
  } catch {
    /* storage disabled */
  }
  placeAttribution();
  setTiles();
  initSheet();
  const shared = location.hash.length > 1 ? decodeState(location.hash) : null;
  if (shared && shared.stops.length) {
    applyOptions(shared);
    if (shared.dwell === null) els.dwell.value = '0';
    for (const s of shared.stops) {
      if (s.lat !== null) overrides.set(s.text, { lat: s.lat, lon: s.lon, label: s.text, moved: false });
      if (s.dwell !== null) dwellByText.set(s.text, s.dwell);
    }
    setRows(shared.stops.map((s) => s.text));
    if (phoneQuery.matches) setSheet('half');
    updateOptSummary();
    run();
  } else {
    setRows(saved ? saved.split('\n') : []);
    if (phoneQuery.matches) setSheet('full');
    updateOptSummary();
  }
})();
