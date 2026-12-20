// Turn a visiting order into a timetable: travel per leg, time spent at each stop,
// and clock times when a departure time is given.

/**
 * @param {object} a
 * @param {number[]} a.order          stop indices in visiting order
 * @param {number[][]} a.durations    seconds
 * @param {number[][]} a.distances    metres
 * @param {number[]} [a.dwell]        minutes spent at each stop (by stop index); the first stop is where you set off, so its dwell is ignored
 * @param {boolean} [a.roundTrip]
 * @returns {{rows: {stop:number|null, travel:number, distance:number, arrive:number, leave:number, back?:boolean}[],
 *            travel:number, distance:number, dwell:number, total:number}}
 *   times are seconds after departure; the round-trip return row has stop = order[0] and back = true
 */
export function buildSchedule({ order, durations, distances, dwell = [], roundTrip = false }) {
  const rows = [];
  let clock = 0;
  let travel = 0;
  let distance = 0;
  let dwellTotal = 0;
  order.forEach((idx, k) => {
    if (k === 0) {
      rows.push({ stop: idx, travel: 0, distance: 0, arrive: 0, leave: 0 });
      return;
    }
    const prev = order[k - 1];
    const t = durations[prev][idx];
    const d = distances[prev][idx];
    const stay = Math.max(0, dwell[idx] || 0) * 60;
    travel += t;
    distance += d;
    dwellTotal += stay;
    const arrive = clock + t;
    clock = arrive + stay;
    rows.push({ stop: idx, travel: t, distance: d, arrive, leave: clock });
  });
  if (roundTrip && order.length > 1) {
    const last = order[order.length - 1];
    const t = durations[last][order[0]];
    const d = distances[last][order[0]];
    travel += t;
    distance += d;
    clock += t;
    rows.push({ stop: order[0], travel: t, distance: d, arrive: clock, leave: clock, back: true });
  }
  return { rows, travel, distance, dwell: dwellTotal, total: clock };
}

/** "09:30" → 570 (minutes after midnight), or null. */
export function parseClock(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text || '');
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/** Clock time `seconds` after a departure at `departMinutes`, e.g. "9:42 AM" or "1:05 AM (+1 day)". */
export function formatClock(departMinutes, seconds, { hour12 = true } = {}) {
  const total = Math.round(departMinutes + seconds / 60);
  const days = Math.floor(total / 1440);
  const inDay = ((total % 1440) + 1440) % 1440;
  const h = Math.floor(inDay / 60);
  const m = String(inDay % 60).padStart(2, '0');
  const text = hour12 ? `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}` : `${String(h).padStart(2, '0')}:${m}`;
  return days > 0 ? `${text} (+${days} day${days > 1 ? 's' : ''})` : text;
}
