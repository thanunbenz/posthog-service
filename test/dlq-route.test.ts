import { beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import express, { type Express } from 'express'

const STRIPE_SECRET = 'whsec_dlq_route_test'
process.env.NODE_ENV = 'test'
process.env.LOG_LEVEL = 'silent'
process.env.REDIS_URL = ''
process.env.STRIPE_WEBHOOK_SECRET = STRIPE_SECRET

let app: Express
let sign: (payload: string) => string
let store: import('../src/store/memory.js').MemoryStore
let dlqStats: typeof import('../src/lib/dlq.js').dlqStats

beforeAll(async () => {
  const { stripeRouter } = await import('../src/webhooks/stripe.js')
  const { MemoryStore } = await import('../src/store/memory.js')
  const { stripe } = await import('../src/lib/stripe.js')
  ;({ dlqStats } = await import('../src/lib/dlq.js'))

  store = new MemoryStore()
  app = express()
  // Resolver returns null → simulates a customer we can't map to a Clerk user.
  app.use('/hooks/stripe', express.raw({ type: '*/*' }), stripeRouter(store, async () => null))
  sign = (payload) => stripe.webhooks.generateTestHeaderString({ payload, secret: STRIPE_SECRET })
})

describe('unresolved stripe event -> dead-letter', () => {
  it('acks, marks resolved:false, and records to the DLQ', async () => {
    const payload = JSON.stringify({ id: 'evt_dlq_1', type: 'invoice.paid', data: { object: { id: 'in_1', customer: 'cus_unknown' } } })
    const res = await request(app).post('/hooks/stripe').set('stripe-signature', sign(payload)).set('content-type', 'application/json').send(payload)

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ resolved: false, deadLettered: true })

    const { size, recent } = await dlqStats(store, 10)
    expect(size).toBe(1)
    expect(recent[0]).toMatchObject({ source: 'stripe', reason: 'unresolved_customer', customerId: 'cus_unknown' })
  })
})
