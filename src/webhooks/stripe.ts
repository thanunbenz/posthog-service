import { Router, type Request, type Response } from 'express'
import { config } from '../config.js'
import { logger } from '../logger.js'
import { constructStripeEvent } from '../lib/stripe.js'
import { createIdentityResolver, retrieveClerkIdFromStripe, type ResolveClerkUserId } from '../lib/identity.js'
import { extractCustomerId, stripeCaptures } from '../events/stripe.js'
import { posthog } from '../lib/posthog.js'
import { deadLetter } from '../lib/dlq.js'
import type { Store } from '../store/index.js'

/**
 * Stripe webhooks: verify signature → dedupe on event id → resolve the customer
 * to a Clerk user id → map into PostHog. `resolve` is injectable for tests.
 */
export function stripeRouter(store: Store, resolve?: ResolveClerkUserId): Router {
  const router = Router()
  const resolveClerkUserId = resolve ?? createIdentityResolver(store, retrieveClerkIdFromStripe)

  router.post('/', async (req: Request, res: Response) => {
    if (!config.STRIPE_WEBHOOK_SECRET) {
      return res.status(503).json({ error: 'stripe webhook not configured' })
    }

    const signature = req.header('stripe-signature') ?? ''
    const raw = req.body as Buffer

    let event
    try {
      event = constructStripeEvent(raw, signature)
    } catch {
      logger.warn('stripe signature verification failed')
      return res.status(400).json({ error: 'invalid signature' })
    }

    const isNew = await store.markIfNew(`stripe:${event.id}`, config.IDEMPOTENCY_TTL_SECONDS)
    if (!isNew) {
      logger.info({ eventId: event.id, type: event.type }, 'stripe duplicate ignored')
      return res.status(200).json({ received: true, duplicate: true, type: event.type })
    }

    const customerId = extractCustomerId(event)
    const distinctId = customerId ? await resolveClerkUserId(customerId) : null

    if (!distinctId) {
      // Can't attribute to a Clerk user — ack (retries won't help) + dead-letter for review.
      logger.warn({ eventId: event.id, type: event.type, customerId }, 'stripe event unresolved to a clerk user')
      await deadLetter(store, {
        source: 'stripe',
        reason: customerId ? 'unresolved_customer' : 'no_customer',
        eventId: event.id,
        eventType: event.type,
        customerId: customerId ?? undefined,
        payload: raw.toString('utf8'),
      })
      return res.status(200).json({ received: true, duplicate: false, type: event.type, resolved: false, deadLettered: true })
    }

    try {
      const captures = stripeCaptures(event, distinctId)
      for (const c of captures) posthog.capture(c)
      logger.info({ eventId: event.id, type: event.type, captured: captures.length }, 'stripe event processed')
      return res.status(200).json({ received: true, duplicate: false, type: event.type, resolved: true, captured: captures.length })
    } catch (err) {
      logger.error({ err, eventId: event.id, type: event.type }, 'stripe dispatch failed')
      await deadLetter(store, {
        source: 'stripe',
        reason: 'dispatch_error',
        eventId: event.id,
        eventType: event.type,
        customerId: customerId ?? undefined,
        payload: raw.toString('utf8'),
      })
      return res.status(200).json({ received: true, duplicate: false, type: event.type, resolved: true, deadLettered: true })
    }
  })

  return router
}
