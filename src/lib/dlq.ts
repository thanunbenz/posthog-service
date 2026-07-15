import { config } from '../config.js'
import { logger } from '../logger.js'
import type { Store } from '../store/index.js'

const DLQ_KEY = 'dlq'

export interface DeadLetter {
  source: 'clerk' | 'stripe'
  reason: string
  eventId?: string
  eventType?: string
  customerId?: string
  /** Raw payload so the event can be inspected / replayed later. */
  payload?: string
  at?: string
}

/**
 * Record an event we couldn't fully process (unresolved identity, mapping error,
 * or a failed send) so nothing disappears silently. Bounded to DLQ_MAX entries.
 */
export async function deadLetter(store: Store, entry: DeadLetter): Promise<void> {
  const record: DeadLetter = { ...entry, at: new Date().toISOString() }
  try {
    await store.listPush(DLQ_KEY, JSON.stringify(record))
    await store.listTrim(DLQ_KEY, config.DLQ_MAX)
  } catch (err) {
    logger.error({ err }, 'failed to write to dead-letter queue')
  }
  logger.warn({ source: entry.source, reason: entry.reason, eventId: entry.eventId }, 'dead-lettered event')
}

/** Summary + most-recent entries for the /admin/dlq endpoint. */
export async function dlqStats(store: Store, limit = 20): Promise<{ size: number; recent: DeadLetter[] }> {
  const size = await store.listLen(DLQ_KEY)
  const raw = await store.listRange(DLQ_KEY, -limit, -1)
  const recent = raw
    .map((s) => {
      try {
        return JSON.parse(s) as DeadLetter
      } catch {
        return null
      }
    })
    .filter((x): x is DeadLetter => x !== null)
    .reverse() // newest first
  return { size, recent }
}
