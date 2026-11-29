// Map with a fixed capacity that drops its least recently used entries; dropped values are
// passed to onEvict, if given (e.g. to free GPU resources).
export class LRU {
  constructor(capacity, onEvict = () => {}) {
    this.capacity = capacity;
    this.onEvict = onEvict;
    this.map = new Map(); // insertion order = least recently used first
  }

  has(key) { return this.map.has(key); }

  /** Value for key, marked most recently used; undefined if absent. */
  get(key) {
    const v = this.map.get(key);
    if (v !== undefined) { this.map.delete(key); this.map.set(key, v); }
    return v;
  }

  set(key, value) {
    this.map.delete(key);
    this.map.set(key, value);
    for (const [k, v] of this.map) {
      if (this.map.size <= this.capacity) break;
      this.map.delete(k);
      this.onEvict(v);
    }
  }
}
