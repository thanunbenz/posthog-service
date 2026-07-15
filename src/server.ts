import express, { type Express, type Request, type Response } from 'express'
import pinoHttp from 'pino-http'
import { logger } from './logger.js'
import { posthog } from './lib/posthog.js'
import { stripeApiConfigured } from './lib/stripe.js'
import { clerkApiConfigured } from './lib/clerk.js'
import { dlqStats } from './lib/dlq.js'
import { config } from './config.js'
import { clerkRouter } from './webhooks/clerk.js'
import { stripeRouter } from './webhooks/stripe.js'
import type { Store } from './store/index.js'

/**
 * Build the Express app. Webhook routes use a raw body parser (signature
 * verification needs the exact bytes); everything else uses JSON.
 */
export function buildApp(store: Store): Express {
  const app = express()
  app.disable('x-powered-by')
  app.use(pinoHttp({ logger }))

  // Liveness: is the process up?
  app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' })
  })

  // Readiness: are dependencies reachable + is config wired?
  app.get('/ready', async (_req: Request, res: Response) => {
    const storeOk = await store.ping()
    const body = {
      status: storeOk ? 'ready' : 'degraded',
      store: storeOk,
      posthog: posthog.enabled,
      clerkWebhook: Boolean(config.CLERK_WEBHOOK_SECRET),
      stripeWebhook: Boolean(config.STRIPE_WEBHOOK_SECRET),
      stripeApi: stripeApiConfigured,
      clerkApi: clerkApiConfigured,
    }
    res.status(storeOk ? 200 : 503).json(body)
  })

  // Dead-letter inspection — disabled unless ADMIN_TOKEN is set.
  app.get('/admin/dlq', async (req: Request, res: Response) => {
    if (!config.ADMIN_TOKEN) return res.status(404).json({ error: 'not found' })
    if (req.header('x-admin-token') !== config.ADMIN_TOKEN) return res.status(403).json({ error: 'forbidden' })
    const limit = Math.min(Number(req.query['limit'] ?? 20) || 20, 200)
    return res.json(await dlqStats(store, limit))
  })

  // Webhooks — raw body only on these paths.
  const raw = express.raw({ type: '*/*', limit: '1mb' })
  app.use('/hooks/clerk', raw, clerkRouter(store))
  app.use('/hooks/stripe', raw, stripeRouter(store))

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'not found' })
  })

  return app
}
