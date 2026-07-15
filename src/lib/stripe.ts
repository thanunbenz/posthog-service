import Stripe from 'stripe'
import { config } from '../config.js'

/**
 * Stripe client. `constructEvent` (signature verification) works with just the
 * webhook secret and no API call, so the client is usable for verification even
 * before STRIPE_SECRET_KEY is provided. The API key is only needed for
 * `customers.retrieve` (Phase 3 identity resolution).
 */
export const stripe = new Stripe(config.STRIPE_SECRET_KEY || 'sk_placeholder_not_configured', {
  // apiVersion omitted -> the SDK's pinned default is used. Webhook signature
  // verification does not depend on it; only live API calls do.
  typescript: true,
  telemetry: false,
})

export const stripeApiConfigured = Boolean(config.STRIPE_SECRET_KEY)

/**
 * Verify + parse a Stripe webhook. Throws if the signature is invalid.
 */
export function constructStripeEvent(rawBody: Buffer, signature: string): Stripe.Event {
  return stripe.webhooks.constructEvent(rawBody, signature, config.STRIPE_WEBHOOK_SECRET)
}
