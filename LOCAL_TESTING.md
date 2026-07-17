# Local testing — prove it works on your laptop first

Run the whole pipeline locally before touching production. Two paths:

- **Path A — offline smoke test** (5 min, no accounts): sign your own webhooks with the bundled scripts and watch them flow. Verifies signature-check, event mapping, idempotency, and the dead-letter queue.
- **Path B — realistic** (with PostHog Cloud + Stripe CLI + optional Clerk tunnel): see real events land in a real PostHog.

Nothing here touches production — it's all test secrets and test data on `localhost`.

---

## Prerequisites

- Node 20+
- (optional) Docker — only if you want Redis; otherwise it uses an in-memory store
- (Path B only) a free PostHog Cloud project, the Stripe CLI, and a tunnel (cloudflared/ngrok) for Clerk

```bash
cd posthog-service
npm install
npm run build      # or use `npm run dev` (hot reload) instead of the built file
```

---

## Path A — offline smoke test (no accounts needed)

### 1. Start the forwarder with throwaway secrets

```bash
# a valid Svix-format secret for Clerk + any string for Stripe
export CLERK_WEBHOOK_SECRET="whsec_$(printf 'clerk-local-secret' | base64)"
export STRIPE_WEBHOOK_SECRET="whsec_stripe_local"

PORT=8080 LOG_LEVEL=info REDIS_URL="" ADMIN_TOKEN="dev" \
  CLERK_WEBHOOK_SECRET="$CLERK_WEBHOOK_SECRET" \
  STRIPE_WEBHOOK_SECRET="$STRIPE_WEBHOOK_SECRET" \
  npm start
```

PostHog is left unset → it runs **disabled** (events are logged, not sent), which is exactly what you want for a wiring test.

### 2. In another terminal, fire test webhooks

```bash
cd posthog-service
export CLERK_WEBHOOK_SECRET="whsec_$(printf 'clerk-local-secret' | base64)"
export STRIPE_WEBHOOK_SECRET="whsec_stripe_local"

node scripts/send-clerk.mjs  user.created
node scripts/send-clerk.mjs  session.created
node scripts/send-stripe.mjs invoice.paid
```

Expected (verified) responses:

```text
clerk  user.created    -> 200 {"received":true,"duplicate":false,"type":"user.created","captured":1}
clerk  session.created -> 200 {"received":true,"duplicate":false,"type":"session.created","captured":1}
stripe invoice.paid    -> 200 {"received":true,"duplicate":false,"type":"invoice.paid","resolved":false,"deadLettered":true}
```

The Stripe event is **deliberately** dead-lettered: identity resolution calls `stripe.customers.retrieve`, and with no `STRIPE_SECRET_KEY` it can't map the customer → so it lands in the DLQ instead of vanishing. That's the safety net working.

### 2b. Prove idempotency (replay the SAME event)

By default `send-stripe.mjs` mints a **random** event id, so running it twice sends two
*different* events — that does **not** test idempotency. Pin the id with `EVENT_ID`:

```bash
ID="evt_idem_$(date +%s)"
EVENT_ID="$ID" node scripts/send-stripe.mjs customer.subscription.created   # 1st
EVENT_ID="$ID" node scripts/send-stripe.mjs customer.subscription.created   # replay
```

Verified output:

```text
1st   -> 200 {"received":true,"duplicate":false,...,"captured":1}
replay-> 200 {"received":true,"duplicate":true,"type":"customer.subscription.created"}
```

The replay is deduped by event id — no second capture, exactly as a provider retry should behave.

### 3. Inspect the dead-letter queue

```bash
curl -s -H "x-admin-token: dev" http://localhost:8080/admin/dlq
# -> {"size":1,"recent":[{"source":"stripe","reason":"unresolved_customer",...,"payload":"..."}]}
```

### What you just proved
- ✅ signatures are verified (bad signatures → 400; try tampering the payload)
- ✅ Clerk events map to PostHog captures (`captured:1`)
- ✅ unmappable events are dead-lettered, not lost, and inspectable
- ✅ the service runs without any real credentials

> Bad-signature check: `curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:8080/hooks/stripe -H "stripe-signature: t=1,v1=bad" -d '{}'` → `400`.

---

## Path B — realistic (real PostHog + Stripe test mode)

### PostHog (see events for real)
1. Sign up at <https://us.posthog.com> (free), copy the **Project API Key** (`phc_...`).
2. Add to the forwarder env: `POSTHOG_HOST=https://us.i.posthog.com` and `POSTHOG_PROJECT_API_KEY=phc_...`.
3. Re-run Path A step 2 → the Clerk events now appear in **PostHog → Activity** as an identified person `user_local_1`.

### Stripe (test mode, via the CLI — no tunnel needed)
1. Install the Stripe CLI, `stripe login`.
2. Forward test webhooks to the forwarder:
   ```bash
   stripe listen --forward-to localhost:8080/hooks/stripe
   # prints:  Ready! Your webhook signing secret is whsec_xxxx
   ```
3. Set `STRIPE_WEBHOOK_SECRET` to **that** `whsec_xxxx`, and `STRIPE_SECRET_KEY=sk_test_...`, then restart the forwarder.
4. Trigger an event: `stripe trigger checkout.session.completed`.
5. To see a **resolved** payment (not dead-lettered), point the event at a customer that
   actually carries the mapping. Either create one:
   ```bash
   stripe customers create --email dev@test.dev -d "metadata[clerkUserId]=user_local_1"
   ```
   …or aim at an existing real customer with `CUSTOMER` (no Stripe CLI needed):
   ```bash
   CUSTOMER=cus_XXXX node scripts/send-stripe.mjs customer.subscription.created
   ```
   With `STRIPE_SECRET_KEY` set, the forwarder does the real `customers.retrieve` →
   `metadata.clerkUserId` lookup. Verified against live test data:
   ```text
   -> 200 {"received":true,"duplicate":false,"resolved":true,"captured":1}
   # and in PostHog:  subscription_started   user_3FD1Uj97WXr70wRmUeo9fNO74mM
   ```
   The payment lands on the **real Clerk person**, merging with that person's client-side
   events (and their `$initial_utm_*` campaign attribution).

> **Find a customer that has the mapping:** not every customer carries `clerkUserId`.
> Audited against live test data: **3 primary / 2 email-fallback / 4 unresolvable**. The
> unresolvable ones are synthetic test customers (correctly dead-lettered); the fallbacks are
> real customers created *before* the app started writing `clerkUserId`. Every customer that
> actually has a **subscription** does carry it — so the revenue path is safe, but the email
> fallback is **required**, not a rarely-used backup.

### Clerk (real webhooks — needs a public URL)
Clerk can't post to `localhost`, so expose it with a tunnel:
```bash
cloudflared tunnel --url http://localhost:8080      # or: ngrok http 8080
```
Put the tunnel URL + `/hooks/clerk` into Clerk Dashboard → Webhooks, copy the signing secret into `CLERK_WEBHOOK_SECRET`, then create a test user in Clerk to fire `user.created`.

> Simpler alternative: skip the tunnel and keep using `node scripts/send-clerk.mjs` — it produces byte-identical signed requests.

### Redis (optional, to test durability)
```bash
docker run -p 6379:6379 redis:7-alpine
# then set REDIS_URL=redis://localhost:6379 before starting the forwarder
```
Now idempotency + the DLQ survive restarts and can be shared across replicas.

---

## Definition of "it works locally"
- [ ] Clerk events return `captured >= 1`
- [ ] a resolved Stripe event (Path B, customer with `clerkUserId`) returns `resolved:true, captured:1`
- [ ] an unresolvable Stripe event lands in `/admin/dlq` (not lost)
- [ ] with a real PostHog key, all events show under one person in **Activity**
- [ ] tampered signatures return `400`

Once all boxes are ticked locally, the only difference for production is **real secrets + a public `hooks.` URL** — the code path is identical.
