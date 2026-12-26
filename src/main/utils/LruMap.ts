// File: src/main/utils/LruMap.ts
// Purpose: Minimal bounded LRU map with optional TTL expiry for main-process caches.

interface LruEntry<V> {
  value: V
  expiresAt: number
}

export class LruMap<K, V> {
  private readonly store = new Map<K, LruEntry<V>>()

  private readonly maxEntries: number

  constructor(
    maxEntries: number,
    private readonly ttlMs = 0
  ) {
    this.maxEntries = Math.max(1, maxEntries)
  }

  get(key: K): V | undefined {
    const entry = this.store.get(key)
    if (!entry) return undefined
    if (entry.expiresAt > 0 && Date.now() >= entry.expiresAt) {
      this.store.delete(key)
      return undefined
    }
    // Refresh recency by moving the entry to the tail
    this.store.delete(key)
    this.store.set(key, entry)
    return entry.value
  }

  set(key: K, value: V): this {
    if (this.store.has(key)) {
      this.store.delete(key)
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey)
      }
    }
    const expiresAt = this.ttlMs > 0 ? Date.now() + this.ttlMs : 0
    this.store.set(key, { value, expiresAt })
    return this
  }

  delete(key: K): boolean {
    return this.store.delete(key)
  }

  clear(): void {
    this.store.clear()
  }

  get size(): number {
    return this.store.size
  }
}
