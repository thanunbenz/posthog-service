import type { Store } from './store.js'

interface Entry {
  value: string
  expiresAt: number | null
}

/**
 * In-memory store. Single-instance and non-durable — fine for dev/tests and
 * acceptable for a single-replica deployment, but state is lost on restart and
 * not shared across replicas. Use Redis in production if you scale out.
 */
export class MemoryStore implements Store {
  private readonly map = new Map<string, Entry>()
  private readonly lists = new Map<string, string[]>()

  private isLive(entry: Entry | undefined): entry is Entry {
    if (!entry) return false
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) return false
    return true
  }

  async markIfNew(key: string, ttlSeconds: number): Promise<boolean> {
    const existing = this.map.get(key)
    if (this.isLive(existing)) return false
    this.map.set(key, { value: '1', expiresAt: Date.now() + ttlSeconds * 1000 })
    return true
  }

  async get(key: string): Promise<string | null> {
    const entry = this.map.get(key)
    if (!this.isLive(entry)) {
      this.map.delete(key)
      return null
    }
    return entry.value
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    this.map.set(key, {
      value,
      expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null,
    })
  }

  async listPush(key: string, value: string): Promise<number> {
    const list = this.lists.get(key) ?? []
    list.push(value)
    this.lists.set(key, list)
    return list.length
  }

  async listLen(key: string): Promise<number> {
    return this.lists.get(key)?.length ?? 0
  }

  async listRange(key: string, start: number, stop: number): Promise<string[]> {
    const list = this.lists.get(key) ?? []
    // Emulate Redis LRANGE semantics (inclusive stop, negative indices).
    const len = list.length
    const s = start < 0 ? Math.max(len + start, 0) : start
    const e = stop < 0 ? len + stop : stop
    return list.slice(s, e + 1)
  }

  async listTrim(key: string, max: number): Promise<void> {
    const list = this.lists.get(key)
    if (list && list.length > max) this.lists.set(key, list.slice(list.length - max))
  }

  async ping(): Promise<boolean> {
    return true
  }

  async close(): Promise<void> {
    this.map.clear()
    this.lists.clear()
  }
}
