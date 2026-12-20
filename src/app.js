// UI: read stops, geocode, get travel times, solve, draw.
/* global L */
import { solveRoute } from './solver.js';
import { geocode, osrmTable, osrmRouteLine } from './api.js';
import { parseLatLon, straightLineMatrix, googleMapsLinks, formatDuration, formatDistance, FALLBACK_SPEED_KMH } from './geo.js';

const MAX_STOPS = 50; // be gentle with the free services

const $ = (id) => document.getElementById(id);
const form = $('form');
const stopsInput = $('stops');
const statusEl = $('status');
const goBtn = $('go');

const map = L.map('map').setView([30, 0], 2);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
const layer = L.layerGroup().addTo(map);

const EXAMPLE = [
  'Brandenburger Tor, Berlin',
  'Alexanderplatz, Berlin',
  'East Side Gallery, Berlin',
  'Checkpoint Charlie, Berlin',
  'Schloss Charlottenburg, Berlin',
  'Museumsinsel, Berlin',
  'Tempelhofer Feld, Berlin',
].join('\n');

const STORAGE_KEY = 'mapme:last-input';
stopsInput.value = localStorage.getItem(STORAGE_KEY) || '';
$('example').addEventListener('click', () => {
  stopsInput.value = EXAMPLE;
});

function setStatus(text, kind = '') {
  statusEl.textContent = text;
  statusEl.className = kind;
}

function shapeOptions(n) {
  const shape = form.elements.shape.value;
  switch (shape) {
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

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function locate(lines) {
  const stops = [];
  const missing = [];
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    const ll = parseLatLon(text);
    if (ll) {
      stops.push({ text, ...ll, label: text });
      continue;
    }
    setStatus(`Looking up ${i + 1} of ${lines.length}: ${text}`);
    const hit = await geocode(text);
    if (hit) stops.push({ text, ...hit });
    else missing.push(text);
  }
  return { stops, missing };
}

async function travelMatrix(stops) {
  try {
    setStatus('Getting driving times…');
    return await osrmTable(stops);
  } catch (err) {
    console.warn('OSRM table failed, using straight lines', err);
    return { ...straightLineMatrix(stops), source: 'straight', error: err.message };
  }
}

function draw(stops, order, matrix, roundTrip, line) {
  layer.clearLayers();
  const seq = order.map((i) => stops[i]);
  seq.forEach((s, k) => {
    const cls = k === 0 ? 'first' : k === seq.length - 1 && !roundTrip ? 'last' : '';
    const icon = L.divIcon({ className: `stop-icon ${cls}`, html: String(k + 1), iconSize: [26, 26] });
    L.marker([s.lat, s.lon], { icon, title: s.text })
      .bindPopup(`<b>${k + 1}. ${escapeHtml(s.text)}</b><br><small>${escapeHtml(s.label || '')}</small>`)
      .addTo(layer);
  });
  const path = line || [...seq, ...(roundTrip ? [seq[0]] : [])].map((s) => [s.lat, s.lon]);
  L.polyline(path, { color: '#2f6f73', weight: 5, opacity: 0.8, dashArray: line ? null : '8 8' }).addTo(layer);
  map.fitBounds(L.latLngBounds(seq.map((s) => [s.lat, s.lon])).pad(0.15));

  // Numbered list with the time to reach each stop from the previous one.
  const list = $('list');
  list.innerHTML = '';
  let totalTime = 0;
  let totalDist = 0;
  const legTo = (a, b) => {
    totalTime += matrix.durations[a][b];
    totalDist += matrix.distances[a][b];
    return `${formatDuration(matrix.durations[a][b])} · ${formatDistance(matrix.distances[a][b])}`;
  };
  order.forEach((idx, k) => {
    const li = document.createElement('li');
    const leg = k === 0 ? 'Start' : legTo(order[k - 1], idx);
    li.innerHTML = `<span class="num">${k + 1}</span><span class="addr">${escapeHtml(stops[idx].text)}</span><span class="leg">${leg}</span>`;
    list.append(li);
  });
  if (roundTrip && order.length > 1) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="num">↺</span><span class="addr">Back to ${escapeHtml(stops[order[0]].text)}</span><span class="leg">${legTo(order[order.length - 1], order[0])}</span>`;
    list.append(li);
  }
  const est = matrix.source === 'straight' ? ' (estimate)' : '';
  $('total').textContent = `· ${formatDuration(totalTime)} driving, ${formatDistance(totalDist)}${est}`;

  // Google Maps hand-off.
  const gm = $('gmaps');
  gm.innerHTML = '';
  const links = googleMapsLinks(seq, { roundTrip });
  links.forEach((href, i) => {
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = links.length > 1 ? `Open part ${i + 1} in Google Maps` : 'Open in Google Maps';
    gm.append(a);
  });
  if (links.length) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary';
    copy.textContent = links.length > 1 ? 'Copy links' : 'Copy link';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(links.join('\n'));
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Copy failed';
      }
    });
    gm.append(copy);
  }
  $('result').hidden = false;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const lines = stopsInput.value.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return setStatus('Enter at least two stops.', 'error');
  if (lines.length > MAX_STOPS) return setStatus(`Please keep it to ${MAX_STOPS} stops or fewer.`, 'error');
  localStorage.setItem(STORAGE_KEY, stopsInput.value);

  goBtn.disabled = true;
  try {
    const { stops, missing } = await locate(lines);
    if (missing.length) {
      return setStatus(`Couldn't find: ${missing.join(' · ')}. Try adding the town or postcode, or use "lat, lon".`, 'error');
    }
    const matrix = await travelMatrix(stops);
    const opts = shapeOptions(stops.length);
    const { order } = solveRoute(matrix.durations, opts);
    const roundTrip = !!opts.roundTrip;

    setStatus('Drawing the route…');
    const ordered = order.map((i) => stops[i]);
    const line = matrix.source === 'osrm' ? await osrmRouteLine(roundTrip ? [...ordered, ordered[0]] : ordered) : null;
    draw(stops, order, matrix, roundTrip, line);

    if (matrix.source === 'straight') {
      setStatus(`Routing service unavailable (${matrix.error}). Times are straight-line estimates at ${FALLBACK_SPEED_KMH} km/h.`, 'warn');
    } else if (matrix.patched) {
      setStatus('Some stops have no road between them; those legs use straight-line estimates.', 'warn');
    } else {
      setStatus('');
    }
  } catch (err) {
    console.error(err);
    setStatus(`Something went wrong: ${err.message}`, 'error');
  } finally {
    goBtn.disabled = false;
  }
});
