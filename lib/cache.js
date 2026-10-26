'use strict';

class MemoryCache {
  constructor(defaultTtl = 5 * 60 * 1000, maxEntries = 500) {
    this.defaultTtl = defaultTtl;
    this.maxEntries = maxEntries;
    this.cache = new Map();
    this.pending = new Map();
    this.opCount = 0;
  }

  get(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > entry.ttl) {
      this.cache.delete(key);
      return null;
    }
    // Refresh LRU order on access
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }

  set(key, value, ttl = this.defaultTtl) {
    this.purgeExpiredIfNeeded();

    // If cache exceeds maxEntries, evict oldest entry (first item in Map)
    if (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }

    this.cache.set(key, {
      value,
      timestamp: Date.now(),
      ttl
    });
  }

  purgeExpiredIfNeeded() {
    this.opCount++;
    if (this.opCount % 25 === 0) {
      const now = Date.now();
      for (const [k, v] of this.cache.entries()) {
        if (now - v.timestamp > v.ttl) {
          this.cache.delete(k);
        }
      }
    }
  }

  has(key) {
    return this.get(key) !== null;
  }

  delete(key) {
    return this.cache.delete(key);
  }

  clear() {
    this.cache.clear();
    this.pending.clear();
  }

  /**
   * Executes fetcher function with request deduplication and caching.
   */
  async getOrFetch(key, fetcher, ttl = this.defaultTtl) {
    const cached = this.get(key);
    if (cached !== null) {
      return cached;
    }

    if (this.pending.has(key)) {
      return await this.pending.get(key);
    }

    const promise = (async () => {
      try {
        const result = await fetcher();
        if (result !== null && result !== undefined) {
          this.set(key, result, ttl);
        }
        return result;
      } finally {
        this.pending.delete(key);
      }
    })();

    this.pending.set(key, promise);
    return await promise;
  }

  getStats() {
    return {
      size: this.cache.size,
      pending: this.pending.size,
      maxEntries: this.maxEntries
    };
  }
}

module.exports = new MemoryCache();
