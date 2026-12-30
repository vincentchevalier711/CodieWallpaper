// Takes kept in memory: the most recent ones, up to KEEP seconds in all, and those that
// hold a pose (pin). The others are read again when needed, in about 6 ms. Measured with
// the 153 animations of a pack: 13 MB instead of 49 MB.
export const KEEP = 90;

export class TakeCache {
  constructor(keep = KEEP) { this.keep = keep; this.clear(); }
  clear() { this.map = new Map(); this.pinned = new Set(); } // key -> { promise, seconds }, oldest first
  pin(key) { this.pinned.add(key); }
  // read(): promise of a take. An error is not kept: the next request tries again.
  get(key, read) {
    const known = this.map.get(key);
    if (known) { this.map.delete(key); this.map.set(key, known); return known.promise; }
    const e = { promise: read(), seconds: 0 }, map = this.map;
    map.set(key, e);
    e.promise.then(k => { e.seconds = k.duration; if (map === this.map) this.#trim(); }, () => { if (map.get(key) === e) map.delete(key); });
    return e.promise;
  }
  // The most recent one always stays, however long it is.
  #trim() {
    const list = [...this.map].filter(([key]) => !this.pinned.has(key));
    let total = list.reduce((n, [, e]) => n + e.seconds, 0);
    for (const [key, e] of list.slice(0, -1)) {
      if (total <= this.keep) break;
      if (e.seconds) { this.map.delete(key); total -= e.seconds; } // 0: still being read
    }
  }
}
