/**
 * Small key/value abstraction used for two things:
 *   1. idempotency  — remember processed webhook ids so retries don't double-send
 *   2. identity cache — cache `cus_... -> user_...` so we don't re-hit Stripe
 *
 * Two implementations: Redis (durable, multi-replica) and in-memory (single
 * instance, non-durable) selected by REDIS_URL. Same interface either way.
 */
export interface Store {
  /**
   * Atomically mark `key` as seen. Returns true if it was NEW (first time),
   * false if it already existed — i.e. a duplicate.
   */
  markIfNew(key: string, ttlSeconds: number): Promise<boolean>

  /** Cache read. */
  get(key: string): Promise<string | null>

  /** Cache write with optional TTL. */
  set(key: string, value: string, ttlSeconds?: number): Promise<void>

  /** Append to a list (used by the dead-letter queue). Returns the new length. */
  listPush(key: string, value: string): Promise<number>

  /** List length. */
  listLen(key: string): Promise<number>

  /** Read a range from a list (0, -1 = all). Newest-first is the caller's concern. */
  listRange(key: string, start: number, stop: number): Promise<string[]>

  /** Cap a list to the last `max` entries (keeps memory bounded). */
  listTrim(key: string, max: number): Promise<void>

  /** For readiness checks. */
  ping(): Promise<boolean>

  close(): Promise<void>
}
