import { describe, expect, it, vi } from 'vitest'
import { createIdentityResolver } from '../src/lib/identity.js'
import { MemoryStore } from '../src/store/memory.js'

describe('createIdentityResolver', () => {
  it('caches after the first retrieve (no second API call)', async () => {
    const retrieve = vi.fn(async (_cus: string) => 'user_1')
    const resolve = createIdentityResolver(new MemoryStore(), retrieve)

    expect(await resolve('cus_1')).toBe('user_1')
    expect(await resolve('cus_1')).toBe('user_1')
    expect(retrieve).toHaveBeenCalledTimes(1) // second call served from cache
  })

  it('returns null and caches nothing when retrieve finds no clerk id', async () => {
    const retrieve = vi.fn(async (_cus: string) => null)
    const resolve = createIdentityResolver(new MemoryStore(), retrieve)

    expect(await resolve('cus_x')).toBeNull()
    expect(await resolve('cus_x')).toBeNull()
    expect(retrieve).toHaveBeenCalledTimes(2) // not cached -> retried
  })
})
