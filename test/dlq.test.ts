import { beforeAll, describe, expect, it } from 'vitest'

process.env.NODE_ENV = 'test'
process.env.LOG_LEVEL = 'silent'
process.env.REDIS_URL = ''

let deadLetter: typeof import('../src/lib/dlq.js').deadLetter
let dlqStats: typeof import('../src/lib/dlq.js').dlqStats
let MemoryStore: typeof import('../src/store/memory.js').MemoryStore

beforeAll(async () => {
  ;({ deadLetter, dlqStats } = await import('../src/lib/dlq.js'))
  ;({ MemoryStore } = await import('../src/store/memory.js'))
})

describe('dead-letter queue', () => {
  it('records entries and returns them newest-first with a size', async () => {
    const store = new MemoryStore()
    await deadLetter(store, { source: 'stripe', reason: 'unresolved_customer', eventId: 'evt_1' })
    await deadLetter(store, { source: 'clerk', reason: 'dispatch_error', eventId: 'evt_2' })

    const { size, recent } = await dlqStats(store, 10)
    expect(size).toBe(2)
    expect(recent[0]).toMatchObject({ eventId: 'evt_2', reason: 'dispatch_error' })
    expect(recent[1]).toMatchObject({ eventId: 'evt_1' })
    expect(recent[0]?.at).toBeTypeOf('string')
  })

  it('caps the list length via listTrim', async () => {
    const store = new MemoryStore()
    for (let i = 0; i < 5; i++) await store.listPush('dlq', String(i))
    await store.listTrim('dlq', 3)
    expect(await store.listLen('dlq')).toBe(3)
    expect(await store.listRange('dlq', 0, -1)).toEqual(['2', '3', '4'])
  })
})
