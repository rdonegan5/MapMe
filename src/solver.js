// Route-order solver: nearest-neighbour construction, then local search
// (2-opt segment reversal plus single-stop relocation) until no move helps.
// Pure functions over a cost matrix m[i][j] (seconds, metres, anything additive).
// The matrix may be asymmetric (one-way streets), so every move is scored on the
// full path cost rather than with a symmetric delta formula.

const EPS = 1e-9;

/** Total cost of visiting `path` in order (and returning to the first stop if roundTrip). */
export function pathCost(m, path, roundTrip = false) {
  let cost = 0;
  for (let i = 0; i < path.length - 1; i++) cost += m[path[i]][path[i + 1]];
  if (roundTrip && path.length > 1) cost += m[path[path.length - 1]][path[0]];
  return cost;
}

/**
 * Greedy tour: from `start`, always go to the closest unvisited stop.
 * If `end` is given, it is kept back and appended last.
 */
export function nearestNeighbour(m, start, end = null) {
  const n = m.length;
  const visited = new Array(n).fill(false);
  visited[start] = true;
  const holdEnd = end !== null && end !== start;
  if (holdEnd) visited[end] = true;
  const path = [start];
  const target = holdEnd ? n - 1 : n;
  let cur = start;
  while (path.length < target) {
    let best = -1;
    for (let j = 0; j < n; j++) {
      if (!visited[j] && (best < 0 || m[cur][j] < m[cur][best])) best = j;
    }
    visited[best] = true;
    path.push(best);
    cur = best;
  }
  if (holdEnd) path.push(end);
  return path;
}

/**
 * Improve `path` in place-free fashion (returns a new array).
 * lo..hi is the movable index range: positions outside it stay fixed.
 */
export function improve(m, path, { roundTrip = false, fixFirst = true, fixLast = false, maxRounds = 200 } = {}) {
  let best = path.slice();
  const n = best.length;
  if (n < 3) return best;
  const lo = roundTrip || fixFirst ? 1 : 0;
  const hi = !roundTrip && fixLast ? n - 2 : n - 1;
  let bestCost = pathCost(m, best, roundTrip);

  for (let round = 0; round < maxRounds; round++) {
    let improved = false;

    // 2-opt: reverse best[i..j].
    for (let i = lo; i < hi; i++) {
      for (let j = i + 1; j <= hi; j++) {
        const cand = best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1));
        const c = pathCost(m, cand, roundTrip);
        if (c < bestCost - EPS) {
          best = cand;
          bestCost = c;
          improved = true;
        }
      }
    }

    // Relocate (or-opt of length 1): move one stop to another position.
    for (let i = lo; i <= hi; i++) {
      for (let j = lo; j <= hi; j++) {
        if (i === j) continue;
        const cand = best.slice();
        const [stop] = cand.splice(i, 1);
        cand.splice(j, 0, stop);
        const c = pathCost(m, cand, roundTrip);
        if (c < bestCost - EPS) {
          best = cand;
          bestCost = c;
          improved = true;
        }
      }
    }

    if (!improved) break;
  }
  return best;
}

/**
 * Find a short visiting order.
 * @param {number[][]} m  cost matrix
 * @param {{start?: number|null, end?: number|null, roundTrip?: boolean}} opts
 *   start: fixed first stop (null = any; round trips default to 0)
 *   end:   fixed last stop (null = any; ignored for round trips)
 * @returns {{order: number[], cost: number}}
 */
export function solveRoute(m, { start = null, end = null, roundTrip = false } = {}) {
  const n = m.length;
  if (n === 0) return { order: [], cost: 0 };
  if (start !== null && end !== null && start === end) roundTrip = true;
  if (n === 1) return { order: [0], cost: 0 };

  if (roundTrip) {
    const s = start ?? 0;
    const order = improve(m, nearestNeighbour(m, s), { roundTrip: true });
    return { order, cost: pathCost(m, order, true) };
  }

  // Open path: try every allowed start for the greedy tour, keep the best.
  const starts = start !== null ? [start] : [...Array(n).keys()].filter((i) => i !== end);
  let seed = null;
  let seedCost = Infinity;
  for (const s of starts) {
    const p = nearestNeighbour(m, s, end);
    const c = pathCost(m, p);
    if (c < seedCost) {
      seed = p;
      seedCost = c;
    }
  }
  const order = improve(m, seed, { fixFirst: start !== null, fixLast: end !== null });
  return { order, cost: pathCost(m, order) };
}
