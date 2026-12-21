// Short-lived cache for routing results, so revisiting a route (reload, share link,
// switching modes back and forth, reordering stops) is instant and spares the free servers.

/** Small string hash (djb2, base36) for compact storage keys. */
export function hashKey(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + text.length.toString(36);
}

/**
 * A TTL cache in front of a Storage-like object (localStorage), with an in-memory copy.
 * Entries older than ttlMs are ignored; at most `max` entries are kept (oldest dropped).
 */
export function makeCache({ storage = null, prefix = 'mapme:cache:', ttlMs = 3 * 3600e3, max = 40, now = () => Date.now() } = {}) {
  const memory = new Map();
  const keyFor = (key) => prefix + hashKey(key);

  function read(k) {
    if (memory.has(k)) return memory.get(k);
    try {
      const raw = storage?.getItem(k);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function prune() {
    if (!storage) return;
    try {
      const entries = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        let t = 0;
        try {
          t = JSON.parse(storage.getItem(k)).t || 0;
        } catch {
          /* corrupt: drop */
        }
        entries.push([k, t]);
      }
      entries.sort((a, b) => b[1] - a[1]);
      entries.forEach(([k, t], i) => {
        if (i >= max || now() - t > ttlMs) storage.removeItem(k);
      });
    } catch {
      /* storage unavailable */
    }
  }

  return {
    get(key) {
      const k = keyFor(key);
      const e = read(k);
      if (!e || e.key !== key || now() - e.t > ttlMs) return null;
      return e.v;
    },
    set(key, value) {
      const k = keyFor(key);
      const e = { key, t: now(), v: value };
      memory.set(k, e);
      try {
        storage?.setItem(k, JSON.stringify(e));
      } catch {
        // Storage full: make room and try once more.
        prune();
        try {
          storage?.setItem(k, JSON.stringify(e));
        } catch {
          /* give up: the memory copy still works for this visit */
        }
      }
      prune();
    },
  };
}

const coordKey = (p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;

/**
 * Travel matrices don't depend on the order stops are listed in, so they are stored in a
 * canonical order (sorted by coordinates). These helpers convert to and from that order.
 * @returns {{key: string, toCanonical: (m:number[][]) => number[][], fromCanonical: (m:number[][]) => number[][]}}
 */
export function canonicalOrder(points) {
  const idx = points.map((p, i) => [coordKey(p), i]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
  const canon = idx.map(([, i]) => i); // canonical position → original index
  const pos = new Array(points.length); // original index → canonical position
  canon.forEach((orig, c) => (pos[orig] = c));
  return {
    key: idx.map(([k]) => k).join(';'),
    toCanonical: (m) => canon.map((oi) => canon.map((oj) => m[oi][oj])),
    fromCanonical: (m) => points.map((_, i) => points.map((__, j) => m[pos[i]][pos[j]])),
  };
}
