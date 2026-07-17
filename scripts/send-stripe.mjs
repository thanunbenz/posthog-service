// Sign + POST a sample Stripe webhook to a locally-running forwarder.
// Usage:  STRIPE_WEBHOOK_SECRET=whsec_... node scripts/send-stripe.mjs [event.type]
//   e.g.  node scripts/send-stripe.mjs invoice.paid
//         node scripts/send-stripe.mjs checkout.session.completed
//
// Note: identity resolution calls stripe.customers.retrieve, so without a real
// STRIPE_SECRET_KEY (+ a test customer carrying metadata.clerkUserId) the event
// will be dead-lettered as "unresolved" — that still proves verify + DLQ work.
import Stripe from 'stripe'

const secret = process.env.STRIPE_WEBHOOK_SECRET
if (!secret) {
  console.error('Set STRIPE_WEBHOOK_SECRET (must match the running forwarder).')
  process.exit(1)
}
const target = process.env.TARGET ?? 'http://localhost:8080'
const type = process.argv[2] ?? 'invoice.paid'
const stripe = new Stripe('sk_placeholder', { telemetry: false })

// CUSTOMER lets you point the event at a REAL Stripe customer id, so identity
// resolution actually runs (customers.retrieve -> metadata.clerkUserId) instead
// of dead-lettering on the fake 'cus_local'. Needs STRIPE_SECRET_KEY on the
// forwarder. e.g. CUSTOMER=cus_123 node scripts/send-stripe.mjs invoice.paid
const customer = process.env.CUSTOMER ?? 'cus_local'

const objects = {
  'invoice.paid': { id: 'in_local', customer, amount_paid: 99000, currency: 'thb', subscription: 'sub_local' },
  'checkout.session.completed': { id: 'cs_local', customer, mode: 'payment', amount_total: 99000, currency: 'thb' },
  'customer.subscription.created': { id: 'sub_local', customer, status: 'active' },
}
const object = objects[type] ?? { id: 'obj_local', customer }
// EVENT_ID pins the Stripe event id so you can REPLAY the exact same event and
// prove idempotency (second delivery must come back duplicate:true, captured:0).
// Without it each run gets a fresh id, which is a new event — not a retry.
const eventId = process.env.EVENT_ID ?? 'evt_local_' + Math.random().toString(36).slice(2)
const payload = JSON.stringify({ id: eventId, type, data: { object } })
const header = stripe.webhooks.generateTestHeaderString({ payload, secret })

const res = await fetch(`${target}/hooks/stripe`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'stripe-signature': header },
  body: payload,
})
console.log(`stripe ${type} ->`, res.status, await res.text())
