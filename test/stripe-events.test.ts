import { describe, expect, it } from 'vitest'
import type Stripe from 'stripe'
import { extractCustomerId, stripeCaptures } from '../src/events/stripe.js'

function ev(type: string, object: Record<string, unknown>): Stripe.Event {
  return { type, data: { object } } as unknown as Stripe.Event
}

describe('extractCustomerId', () => {
  it('reads a bare customer id', () => {
    expect(extractCustomerId(ev('invoice.paid', { customer: 'cus_1' }))).toBe('cus_1')
  })
  it('reads an expanded customer object', () => {
    expect(extractCustomerId(ev('invoice.paid', { customer: { id: 'cus_2' } }))).toBe('cus_2')
  })
  it('returns null when absent', () => {
    expect(extractCustomerId(ev('invoice.paid', {}))).toBeNull()
  })
})

describe('stripeCaptures — double-counting rule', () => {
  const uid = 'user_1'

  it('one-time checkout -> payment_succeeded with amount', () => {
    const out = stripeCaptures(
      ev('checkout.session.completed', { id: 'cs_1', mode: 'payment', amount_total: 99000, currency: 'thb' }),
      uid,
    )
    expect(out).toEqual([
      { distinctId: uid, event: 'payment_succeeded', properties: { amount: 990, currency: 'thb', mode: 'payment', checkout_id: 'cs_1' } },
    ])
  })

  it('subscription checkout -> checkout_completed (NOT payment_succeeded)', () => {
    const out = stripeCaptures(ev('checkout.session.completed', { id: 'cs_2', mode: 'subscription' }), uid)
    expect(out).toEqual([{ distinctId: uid, event: 'checkout_completed', properties: { mode: 'subscription' } }])
  })

  it('invoice.paid -> payment_succeeded (recurring revenue)', () => {
    const out = stripeCaptures(
      ev('invoice.paid', { id: 'in_1', amount_paid: 49900, currency: 'thb', subscription: 'sub_1', billing_reason: 'subscription_cycle' }),
      uid,
    )
    expect(out[0]).toMatchObject({ event: 'payment_succeeded', properties: { amount: 499, subscription: 'sub_1' } })
  })

  it('subscription lifecycle events', () => {
    expect(stripeCaptures(ev('customer.subscription.created', { id: 'sub_1', status: 'active' }), uid)[0]).toMatchObject({ event: 'subscription_started', properties: { subscription_id: 'sub_1', status: 'active' } })
    expect(stripeCaptures(ev('customer.subscription.updated', { id: 'sub_1' }), uid)[0]).toMatchObject({ event: 'subscription_changed' })
    expect(stripeCaptures(ev('customer.subscription.deleted', { id: 'sub_1' }), uid)[0]).toMatchObject({ event: 'subscription_cancelled' })
  })

  it('charge.refunded -> payment_refunded', () => {
    const out = stripeCaptures(ev('charge.refunded', { id: 'ch_1', amount_refunded: 99000, currency: 'thb' }), uid)
    expect(out[0]).toMatchObject({ event: 'payment_refunded', properties: { amount: 990 } })
  })

  it('ignores unknown types', () => {
    expect(stripeCaptures(ev('payment_intent.created', { id: 'pi_1' }), uid)).toEqual([])
  })
})
