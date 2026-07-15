import { config } from '../config.js'
import { logger } from '../logger.js'
import { MemoryStore } from './memory.js'
import { RedisStore } from './redis.js'
import type { Store } from './store.js'

export type { Store } from './store.js'

/** Pick the store implementation based on config. */
export function createStore(): Store {
  if (config.REDIS_URL) {
    logger.info('using Redis store')
    return new RedisStore(config.REDIS_URL)
  }
  logger.warn('REDIS_URL not set — using in-memory store (single instance, non-durable)')
  return new MemoryStore()
}
