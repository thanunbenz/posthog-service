import { Router, type Request, type Response } from 'express'
import { Webhook } from 'svix'
import { config } from '../config.js'
import { logger } from '../logger.js'
import { posthog } from '../lib/posthog.js'
import { deadLetter } from '../lib/dlq.js'
import { clerkCaptures, type ClerkEvent } from '../events/clerk.js'
import type { Store } from '../store/index.js'

/**
 * Clerk webhooks are signed with Svix. We verify the raw body against the
 * signing secret, dedupe on the `svix-id` header, then (Phase 2) map the event
 * into PostHog. For now Phase 1 just verifies + acks.
 */
export function clerkRouter(store: Store): Router {
  const router = Router()

  router.post('/', async (req: Request, res: Response) => {
    if (!config.CLERK_WEBHOOK_SECRET) {
      return res.status(503).json({ error: 'clerk webhook not configured' })
    }

    const raw = req.body as Buffer
    const headers = {
      'svix-id': req.header('svix-id') ?? '',
      'svix-timestamp': req.header('svix-timestamp') ?? '',
      'svix-signature': req.header('svix-signature') ?? '',
    }

    let evt: ClerkEvent
    try {
      const wh = new Webhook(config.CLERK_WEBHOOK_SECRET)
      evt = wh.verify(raw.toString('utf8'), headers) as ClerkEvent
    } catch {
      logger.warn({ svixId: headers['svix-id'] }, 'clerk signature verification failed')
      return res.status(400).json({ error: 'invalid signature' })
    }

    const eventId = headers['svix-id']
    const isNew = await store.markIfNew(`clerk:${eventId}`, config.IDEMPOTENCY_TTL_SECONDS)
    if (!isNew) {
      logger.info({ eventId, type: evt.type }, 'clerk duplicate ignored')
      return res.status(200).json({ received: true, duplicate: true })
    }

    try {
      const captures = clerkCaptures(evt)
      for (const c of captures) posthog.capture(c)
      logger.info({ eventId, type: evt.type, captured: captures.length }, 'clerk event processed')
      return res.status(200).json({ received: true, duplicate: false, type: evt.type, captured: captures.length })
    } catch (err) {
      logger.error({ err, eventId, type: evt.type }, 'clerk dispatch failed')
      await deadLetter(store, {
        source: 'clerk',
        reason: 'dispatch_error',
        eventId,
        eventType: evt.type,
        payload: raw.toString('utf8'),
      })
      return res.status(200).json({ received: true, duplicate: false, type: evt.type, deadLettered: true })
    }
  })

  return router
}
