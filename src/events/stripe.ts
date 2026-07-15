import type Stripe from 'stripe'
import { type CaptureInput, compact, num, str } from './types.js'

/**
 * Pull the Stripe customer id (`cus_...`) out of a webhook event's object.
 * Works whether `customer` is a bare id (usual) or an expanded object.
 */
export function extractCustomerId(event: Stripe.Event): string | null {
  const obj = event.data.object as unknown as Record<string, unknown>
  const customer = obj['customer']
  if (typeof customer === 'string') return customer
  if (customer && typeof customer === 'object') return str(customer, 'id') ?? null
  return null
}

function money(amountInCents: number | undefined, currency: string | undefined, extra: Record<string, unknown>) {
  return compact({
    amount: amountInCents !== undefined ? amountInCents / 100 : undefined,
    currency,
    ...extra,
  })
}

function subscriptionProps(sub: Record<string, unknown>): Record<string, unknown> {
  const items = sub['items']
  let priceId: string | undefined
  if (items && typeof items === 'object' && Array.isArray((items as Record<string, unknown>)['data'])) {
    const first = ((items as Record<string, unknown>)['data'] as unknown[])[0]
    const price = first && typeof first === 'object' ? (first as Record<string, unknown>)['price'] : undefined
    priceId = str(price, 'id')
  }
  return compact({ subscription_id: str(sub, 'id'), status: str(sub, 'status'), price_id: priceId })
}

/**
 * Map a Stripe event into PostHog captures, given the already-resolved Clerk
 * user id. Pure + testable.
 *
 * Double-counting rule (a single payment fires several events):
 *   - one-time purchase  → `payment_succeeded` from `checkout.session.completed` (mode=payment)
 *   - recurring / first subscription charge → `payment_succeeded` from `invoice.paid`
 *   - subscription lifecycle → from `customer.subscription.*` only
 * so revenue is counted exactly once per payment.
 */
export function stripeCaptures(event: Stripe.Event, distinctId: string): CaptureInput[] {
  const obj = event.data.object as unknown as Record<string, unknown>

  switch (event.type) {
    case 'checkout.session.completed': {
      const mode = str(obj, 'mode')
      if (mode === 'payment') {
        return [
          {
            distinctId,
            event: 'payment_succeeded',
            properties: money(num(obj, 'amount_total'), str(obj, 'currency'), {
              mode,
              checkout_id: str(obj, 'id'),
            }),
          },
        ]
      }
      // subscription checkout → funnel marker only; revenue comes from invoice.paid
      return [{ distinctId, event: 'checkout_completed', properties: compact({ mode }) }]
    }

    case 'invoice.paid':
      return [
        {
          distinctId,
          event: 'payment_succeeded',
          properties: money(num(obj, 'amount_paid'), str(obj, 'currency'), {
            invoice_id: str(obj, 'id'),
            subscription: str(obj, 'subscription'),
            billing_reason: str(obj, 'billing_reason'),
          }),
        },
      ]

    case 'customer.subscription.created':
      return [{ distinctId, event: 'subscription_started', properties: subscriptionProps(obj) }]

    case 'customer.subscription.updated':
      return [{ distinctId, event: 'subscription_changed', properties: subscriptionProps(obj) }]

    case 'customer.subscription.deleted':
      return [{ distinctId, event: 'subscription_cancelled', properties: subscriptionProps(obj) }]

    case 'charge.refunded':
      return [
        {
          distinctId,
          event: 'payment_refunded',
          properties: money(num(obj, 'amount_refunded'), str(obj, 'currency'), { charge_id: str(obj, 'id') }),
        },
      ]

    default:
      return []
  }
}
