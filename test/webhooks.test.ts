import { beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import type { Express } from 'express'

// Configure BEFORE importing anything that reads config (config is a singleton
// loaded at import time). Secrets here are test-only, generated locally.
const CLERK_SECRET = 'whsec_' + Buffer.from('clerk-test-secret-key-material').toString('base64')
const STRIPE_SECRET = 'whsec_stripe_test_secret'

process.env.NODE_ENV = 'test'
process.env.LOG_LEVEL = 'silent'
process.env.REDIS_URL = ''
process.env.CLERK_WEBHOOK_SECRET = CLERK_SECRET
process.env.STRIPE_WEBHOOK_SECRET = STRIPE_SECRET
process.env.POSTHOG_PROJECT_API_KEY = ''

let app: Express
let signStripe: (payload: string) => string
let clerkHeaders: (payload: string, id?: string) => Record<string, string>

beforeAll(async () => {
  const { buildApp } = await import('../src/server.js')
  const { MemoryStore } = await import('../src/store/memory.js')
  const { stripe } = await import('../src/lib/stripe.js')
  const { Webhook } = await import('svix')

  app = buildApp(new MemoryStore())

  signStripe = (payload) => stripe.webhooks.generateTestHeaderString({ payload, secret: STRIPE_SECRET })

  clerkHeaders = (payload, id = 'msg_test_1') => {
    const wh = new Webhook(CLERK_SECRET)
    const timestamp = new Date()
    const signature = wh.sign(id, timestamp, payload)
    return {
      'svix-id': id,
      'svix-timestamp': Math.floor(timestamp.getTime() / 1000).toString(),
      'svix-signature': signature,
    }
  }
})

describe('health', () => {
  it('GET /health -> ok', async () => {
    const res = await request(app).get('/health')
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('ok')
  })

  it('GET /ready -> ready with memory store', async () => {
    const res = await request(app).get('/ready')
    expect(res.status).toBe(200)
    expect(res.body.store).toBe(true)
  })
})

describe('stripe webhook', () => {
  const payload = JSON.stringify({ id: 'evt_stripe_1', type: 'checkout.session.completed', data: { object: {} } })

  it('accepts a validly signed event', async () => {
    const res = await request(app)
      .post('/hooks/stripe')
      .set('stripe-signature', signStripe(payload))
      .set('content-type', 'application/json')
      .send(payload)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ received: true, duplicate: false, type: 'checkout.session.completed' })
  })

  it('dedupes a replayed event', async () => {
    const res = await request(app)
      .post('/hooks/stripe')
      .set('stripe-signature', signStripe(payload))
      .set('content-type', 'application/json')
      .send(payload)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ received: true, duplicate: true })
  })

  it('rejects an invalid signature', async () => {
    const res = await request(app)
      .post('/hooks/stripe')
      .set('stripe-signature', 't=1,v1=deadbeef')
      .set('content-type', 'application/json')
      .send(payload)
    expect(res.status).toBe(400)
  })
})

describe('clerk webhook', () => {
  const payload = JSON.stringify({ type: 'user.created', data: { id: 'user_abc' } })

  it('accepts a validly signed event', async () => {
    const res = await request(app)
      .post('/hooks/clerk')
      .set(clerkHeaders(payload, 'msg_clerk_1'))
      .set('content-type', 'application/json')
      .send(payload)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ received: true, duplicate: false, type: 'user.created' })
  })

  it('rejects an invalid signature', async () => {
    const res = await request(app)
      .post('/hooks/clerk')
      .set({ 'svix-id': 'x', 'svix-timestamp': '1', 'svix-signature': 'v1,bad' })
      .set('content-type', 'application/json')
      .send(payload)
    expect(res.status).toBe(400)
  })
})
