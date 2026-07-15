import { beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import express, { type Express } from 'express'

const STRIPE_SECRET = 'whsec_stripe_route_test'
process.env.NODE_ENV = 'test'
process.env.LOG_LEVEL = 'silent'
process.env.REDIS_URL = ''
process.env.STRIPE_WEBHOOK_SECRET = STRIPE_SECRET

let app: Express
let sign: (payload: string) => string

beforeAll(async () => {
  const { stripeRouter } = await import('../src/webhooks/stripe.js')
  const { MemoryStore } = await import('../src/store/memory.js')
  const { stripe } = await import('../src/lib/stripe.js')

  app = express()
  // Inject a resolver so we don't hit the live Stripe API.
  app.use('/hooks/stripe', express.raw({ type: '*/*' }), stripeRouter(new MemoryStore(), async () => 'user_123'))

  sign = (payload) => stripe.webhooks.generateTestHeaderString({ payload, secret: STRIPE_SECRET })
})

describe('stripe route (with injected resolver)', () => {
  it('resolves the customer and captures a payment', async () => {
    const payload = JSON.stringify({
      id: 'evt_1',
      type: 'invoice.paid',
      data: { object: { id: 'in_1', customer: 'cus_1', amount_paid: 99000, currency: 'thb' } },
    })
    const res = await request(app).post('/hooks/stripe').set('stripe-signature', sign(payload)).set('content-type', 'application/json').send(payload)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ received: true, resolved: true, captured: 1, type: 'invoice.paid' })
  })

  it('acks but marks unresolved when there is no customer', async () => {
    const payload = JSON.stringify({ id: 'evt_2', type: 'invoice.paid', data: { object: { id: 'in_2' } } })
    const res = await request(app).post('/hooks/stripe').set('stripe-signature', sign(payload)).set('content-type', 'application/json').send(payload)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ resolved: false })
  })
})
