import Redis from 'ioredis'
import type { Store } from './store.js'

const PREFIX = 'deeprun:fwd:'

/**
 * Redis-backed store. Durable and shared across replicas. `markIfNew` uses
 * SET NX EX which is atomic, so concurrent duplicate webhooks can't both win.
 */
export class RedisStore implements Store {
  private readonly redis: Redis

  constructor(url: string) {
    this.redis = new Redis(url, {
      lazyConnect: false,
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
    })
  }

  async markIfNew(key: string, ttlSeconds: number): Promise<boolean> {
    const res = await this.redis.set(PREFIX + key, '1', 'EX', ttlSeconds, 'NX')
    return res === 'OK'
  }

  async get(key: string): Promise<string | null> {
    return this.redis.get(PREFIX + key)
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds) await this.redis.set(PREFIX + key, value, 'EX', ttlSeconds)
    else await this.redis.set(PREFIX + key, value)
  }

  async listPush(key: string, value: string): Promise<number> {
    return this.redis.rpush(PREFIX + key, value)
  }

  async listLen(key: string): Promise<number> {
    return this.redis.llen(PREFIX + key)
  }

  async listRange(key: string, start: number, stop: number): Promise<string[]> {
    return this.redis.lrange(PREFIX + key, start, stop)
  }

  async listTrim(key: string, max: number): Promise<void> {
    await this.redis.ltrim(PREFIX + key, -max, -1)
  }

  async ping(): Promise<boolean> {
    try {
      return (await this.redis.ping()) === 'PONG'
    } catch {
      return false
    }
  }

  async close(): Promise<void> {
    await this.redis.quit()
  }
}
