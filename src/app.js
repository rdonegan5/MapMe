// UI: read stops, geocode, get travel times, solve, draw, share.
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

const $ = (id) => document.getElementById(id);
const els = Object.fromEntries(
  ['form', 'stops', 'mode', 'depart', 'dwell', 'units', 'orskey', 'status', 'go', 'result', 'total', 'list', 'actions', 'example', 'clearcache'].map(
    (id) => [id, $(id)],
  ),
);

const hour12 = (() => {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 !== false;
  } catch {
    return true;
  }
})();

// ---------- Map ----------
const map = L.map('map').setView([39.5, -98.35], 4);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
const markerLayer = L.layerGroup().addTo(map);
const lineLayer = L.layerGroup().addTo(map);

// ---------- State ----------
const overrides = new Map(); // stop text → {lat, lon, label, moved}: pins dragged on the map or loaded from a share link
const choices = new Map(); // stop text → the geocoder match the user picked ({lat, lon, label})
const dwellByText = new Map(); // stop text → minutes spent there (overrides the global value)
let current = null; // last solved route
let matrixMemo = { key: '', value: null };
let runId = 0;

const EXAMPLE = [
  'The White House, Washington, DC',
  'Lincoln Memorial, Washington, DC',
  'United States Capitol',
  'National Air and Space Museum, Washington, DC',
  'Jefferson Memorial',
  'Union Station, Washington, DC',
  'National Zoo, Washington, DC',
].join('\n');

// ---------- Small helpers ----------
function setStatus(text, kind = '') {
  els.status.textContent = text;
  els.status.className = kind;
}
const shape = () => els.form.elements.shape.value;
const orsKey = () => els.orskey.value.trim();
const lines = () => els.stops.value.split('\n').map((l) => l.trim()).filter(Boolean);
const globalDwell = () => Math.max(0, Number(els.dwell.value) || 0);
const dwellFor = (text) => dwellByText.get(text) ?? globalDwell();
const clock = (dep, s) => formatClock(dep, s, { hour12 });
const sameSpot = (a, b) => Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lon - b.lon) < 1e-5;
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return e;
};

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

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ mode: els.mode.value, units: els.units.value, dwell: els.dwell.value, shape: shape() }));
    localStorage.setItem(TEXT_KEY, els.stops.value);
  } catch {
    /* storage disabled */
  }
}

function applyOptions(o) {
  if (o.mode) els.mode.value = o.mode;
  if (o.units) els.units.value = o.units;
  if (o.dwell != null && o.dwell !== '') els.dwell.value = o.dwell;
  if (o.shape) els.form.elements.shape.value = o.shape;
  if (o.depart) els.depart.value = o.depart;
}

function updateHash() {
  if (!current) return;
  const state = {
    stops: current.stops.map((s) => ({ text: s.text, lat: s.lat, lon: s.lon, dwell: dwellByText.get(s.text) ?? null })),
    shape: shape(),
    mode: els.mode.value,
    units: els.units.value,
    depart: els.depart.value || null,
    dwell: globalDwell() || null,
  };
  history.replaceState(null, '', `#${encodeState(state)}`);
}

// ---------- Main flow ----------
async function run() {
  const texts = lines();
  if (texts.length < 2) return setStatus('Enter at least two stops, one per line.', 'error');
  if (texts.length > MAX_STOPS) return setStatus(`Please keep it to ${MAX_STOPS} stops or fewer.`, 'error');
  savePrefs();
  const id = ++runId;
  els.go.disabled = true;
  try {
    // 1. Where is each stop?
    const entries = [];
    const missing = [];
    for (let i = 0; i < texts.length; i++) {
      const text = texts[i];
      const ov = overrides.get(text);
      if (ov) {
        entries.push({ text, cands: [ov], fixed: 0, source: ov.moved ? 'moved' : 'link' });
        continue;
      }
      const ll = parseLatLon(text);
      if (ll) {
        entries.push({ text, cands: [{ ...ll, label: text }], fixed: 0, source: 'coords' });
        continue;
      }
      setStatus(`Finding stop ${i + 1} of ${texts.length}: ${text}`);
      const cands = await geocode(text);
      if (id !== runId) return;
      if (cands.length) entries.push({ text, cands, fixed: choices.get(text) ?? null, source: 'geocode' });
      else missing.push(text);
    }
    if (missing.length) {
      return setStatus(`Couldn't find: ${missing.join(' · ')}. Try adding the city and state or zip code, or use "lat, lon".`, 'error');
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
      // auto: we chose something other than the geocoder's first answer, so say so in the list.
      return { text: e.text, lat: c.lat, lon: c.lon, label: c.label, cands: e.cands, pick: picks[i], source: e.source, auto: e.source === 'geocode' && picks[i] !== 0 && fixedIdx(e) === null };
    });

    // 2. Travel times between every pair.
    const mode = els.mode.value;
    const key = orsKey();
    const mkey = `${mode}|${key ? 'ors' : 'free'}|${stops.map((s) => `${s.lat.toFixed(6)},${s.lon.toFixed(6)}`).join(';')}`;
    let matrix;
    if (matrixMemo.key === mkey) {
      matrix = matrixMemo.value;
    } else {
      setStatus(`Getting ${MODE_WORD[mode]} times from the ${providerName(mode, key)}…`);
      matrix = await travelMatrix(stops, mode, key);
      if (id !== runId) return;
      if (matrix.source === 'road') matrixMemo = { key: mkey, value: matrix };
    }

    // 3. Best order.
    const opts = shapeOptions(stops.length);
    const { order } = solveRoute(matrix.durations, opts);
    current = { stops, matrix, order, roundTrip: !!opts.roundTrip, mode, line: null };
    drawMap(true);
    renderList();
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

    if (matrix.source === 'straight') {
      const speed = els.units.value === 'mi' ? `${Math.round(MODE_SPEED_KMH[mode] / 1.609)} mph` : `${MODE_SPEED_KMH[mode]} km/h`;
      setStatus(`Couldn't reach the ${providerName(mode, key)} (${matrix.error}). Times are straight-line estimates at ${speed}.`, 'warn');
    } else if (matrix.patched) {
      setStatus('Some stops have no route between them; those legs use straight-line estimates.', 'warn');
    } else {
      setStatus('');
    }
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
  L.polyline(path, { color: '#2f6f73', weight: 5, opacity: 0.85, dashArray: line ? null : '8 8' }).addTo(lineLayer);
}

function drawMap(fit) {
  markerLayer.clearLayers();
  const { stops, order, roundTrip } = current;
  order.forEach((idx, k) => {
    const s = stops[idx];
    const cls = k === 0 ? 'first' : k === order.length - 1 && !roundTrip ? 'last' : '';
    const icon = L.divIcon({ className: `stop-icon ${cls}`, html: String(k + 1), iconSize: [28, 28] });
    const marker = L.marker([s.lat, s.lon], { icon, title: `${k + 1}. ${s.text}`, draggable: true, autoPan: true });
    const popup = el('div', {}, el('b', { textContent: `${k + 1}. ${s.text}` }), el('br'), el('small', { textContent: s.label || '' }));
    marker.bindPopup(popup);
    marker.on('dragend', () => {
      const { lat, lng } = marker.getLatLng();
      overrides.set(s.text, { lat, lon: lng, label: 'Moved on the map', moved: true });
      run();
    });
    marker.addTo(markerLayer);
  });
  drawLine();
  if (fit) map.fitBounds(L.latLngBounds(stops.map((s) => [s.lat, s.lon])).pad(0.15));
}

function renderList() {
  const { stops, matrix, order, roundTrip, mode } = current;
  const units = els.units.value;
  const dep = parseClock(els.depart.value);
  const sched = buildSchedule({ order, durations: matrix.durations, distances: matrix.distances, dwell: stops.map((s) => dwellFor(s.text)), roundTrip });

  els.list.replaceChildren(
    ...sched.rows.map((r, k) => {
      const s = stops[r.stop];
      const isLast = !roundTrip && k === sched.rows.length - 1;
      const li = el('li', { className: k === 0 ? 'first' : r.back || isLast ? 'last' : '' });
      li.append(el('span', { className: 'num', textContent: r.back ? '↺' : String(k + 1) }));
      li.append(el('span', { className: 'addr', textContent: r.back ? `Back to ${s.text}` : s.text }));

      let meta;
      if (k === 0) meta = dep !== null ? `Leave at ${clock(dep, 0)}` : 'Start here';
      else {
        meta = `${formatDuration(r.travel)} · ${formatDistance(r.distance, units)} · `;
        meta += dep !== null ? `arrive ${clock(dep, r.arrive)}` : `arrive after ${formatDuration(r.arrive)}`;
        if (r.leave > r.arrive) meta += dep !== null ? `, leave ${clock(dep, r.leave)}` : `, stay ${formatDuration(r.leave - r.arrive)}`;
      }
      li.append(el('span', { className: 'meta', textContent: meta }));

      if (!r.back) {
        const tools = el('span', { className: 'tools' });
        if (s.source === 'geocode' && s.cands.length > 1) {
          const sel = el('select', { title: 'This address matches several places' });
          s.cands.forEach((c, i) => sel.append(el('option', { value: String(i), textContent: c.label.length > 70 ? `${c.label.slice(0, 67)}…` : c.label, selected: i === s.pick })));
          sel.setAttribute('aria-label', `Which place is "${s.text}"?`);
          if (s.auto) tools.append(el('span', { className: 'meta', textContent: 'Several places match; picked the one nearest your other stops:' }));
          sel.addEventListener('change', () => {
            choices.set(s.text, s.cands[Number(sel.value)]);
            run();
          });
          tools.append(sel);
        }
        if (s.source === 'moved') {
          const undo = el('button', { type: 'button', className: 'linkish', textContent: 'Undo move' });
          undo.addEventListener('click', () => {
            overrides.delete(s.text);
            run();
          });
          tools.append(undo);
        }
        if (k > 0) {
          const stay = el('input', { type: 'number', min: '0', max: '1440', step: '5', inputMode: 'numeric', placeholder: String(globalDwell()), value: dwellByText.has(s.text) ? String(dwellByText.get(s.text)) : '' });
          stay.setAttribute('aria-label', `Minutes at ${s.text}`);
          stay.addEventListener('change', () => {
            if (stay.value === '') dwellByText.delete(s.text);
            else dwellByText.set(s.text, Math.max(0, Number(stay.value) || 0));
            renderList();
            updateHash();
          });
          tools.append(el('label', {}, 'Stay ', stay, ' min'));
        }
        if (tools.childNodes.length) li.append(tools);
      }
      return li;
    }),
  );

  const est = matrix.source === 'straight' ? ' (estimate)' : '';
  let total = `${formatDuration(sched.total)} in total: ${formatDuration(sched.travel)} ${MODE_WORD[mode]}, ${formatDistance(sched.distance, units)}${est}`;
  if (sched.dwell) total += `, ${formatDuration(sched.dwell)} at stops`;
  if (dep !== null) total += `. ${roundTrip ? 'Back' : 'Done'} by ${clock(dep, sched.total)}.`;
  els.total.textContent = total;

  // Hand-off and sharing.
  const seq = order.map((i) => stops[i]);
  const links = googleMapsLinks(seq, { roundTrip, travelmode: GMAPS_MODE[mode] });
  const actions = links.map((href, i) =>
    el('a', { className: 'button', href, target: '_blank', rel: 'noopener', textContent: links.length > 1 ? `Google Maps, part ${i + 1}` : 'Open in Google Maps' }),
  );
  const copyButton = (label, getText) => {
    const b = el('button', { type: 'button', className: 'secondary', textContent: label });
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(getText());
        b.textContent = 'Copied!';
      } catch {
        b.textContent = 'Copy failed';
      }
      setTimeout(() => (b.textContent = label), 2000);
    });
    return b;
  };
  if (links.length) actions.push(copyButton(links.length > 1 ? 'Copy Google Maps links' : 'Copy Google Maps link', () => links.join('\n')));
  actions.push(copyButton('Copy share link', () => location.href));
  if (links.length > 1) actions.push(el('p', { className: 'hint', textContent: 'Google Maps takes up to 10 stops per link, so the route is split into parts.' }));
  els.actions.replaceChildren(...actions);
  els.result.hidden = false;
}

// ---------- Events ----------
els.form.addEventListener('submit', (e) => {
  e.preventDefault();
  run();
});
els.example.addEventListener('click', () => {
  els.stops.value = EXAMPLE;
  run();
});
els.mode.addEventListener('change', () => (current ? run() : savePrefs()));
els.form.querySelectorAll('input[name="shape"]').forEach((r) => r.addEventListener('change', () => (current ? run() : savePrefs())));
for (const input of [els.depart, els.dwell, els.units]) {
  input.addEventListener('change', () => {
    savePrefs();
    if (current) {
      renderList();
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
$('clearcache').addEventListener('click', () => {
  Object.keys(localStorage)
    .filter((k) => k.startsWith('mapme:geo:'))
    .forEach((k) => localStorage.removeItem(k));
  $('clearcache').textContent = 'Forgotten';
});

// ---------- Start-up ----------
(function init() {
  try {
    applyOptions(JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'));
    els.orskey.value = localStorage.getItem(ORS_KEY) || '';
  } catch {
    /* storage disabled */
  }
  const shared = location.hash.length > 1 ? decodeState(location.hash) : null;
  if (shared && shared.stops.length) {
    applyOptions(shared);
    if (shared.dwell === null) els.dwell.value = '0';
    els.stops.value = shared.stops.map((s) => s.text).join('\n');
    for (const s of shared.stops) {
      if (s.lat !== null) overrides.set(s.text, { lat: s.lat, lon: s.lon, label: s.text, moved: false });
      if (s.dwell !== null) dwellByText.set(s.text, s.dwell);
    }
    run();
  } else {
    els.stops.value = localStorage.getItem(TEXT_KEY) || '';
  }
})();
