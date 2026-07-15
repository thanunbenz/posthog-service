# Analytics Forwarder

Forwards **Clerk** and **Stripe** webhooks (and, later, proxy-injected client events) into self-hosted **PostHog** — **without touching the production app**. See [../FORWARDER_PLAN.md](../FORWARDER_PLAN.md) for the full design.

- **Stack:** TypeScript · Express · Redis (idempotency + identity cache) · posthog-node
- **Identity:** `distinctId` = Clerk user id. Stripe events resolve via `customer.metadata.clerkUserId`.
- **Deploy:** a container next to PostHog, behind the central front proxy (`hooks.yourcompany.com`).

## Status

| Phase | State |
|---|---|
| 1 — skeleton: health, signed webhook verify, idempotency, graceful shutdown | ✅ done |
| 2 — Clerk events → identify + lifecycle | ✅ done |
| 3 — Stripe events → payments/subscriptions (identity resolve) | ✅ done |
| 3.5 — warm cus_→clerk cache from Stripe | ⬜ optional |
| 4 — reliability: dead-letter queue, email fallback, flush tuning, /admin/dlq | ✅ done |
| 5 — client autocapture via proxy injection (see [client/](client/)) | ✅ done |
| 6 — verify against real Clerk/Stripe/PostHog | ⬜ needs keys |

## Develop (no real keys needed)

Secrets are optional — routes whose secret is missing return 503, PostHog runs disabled, and the store falls back to in-memory. Tests generate their own signatures.

```bash
npm install
npm test          # unit tests (signature verify, idempotency, health)
npm run typecheck
npm run dev        # hot-reload dev server on :8080
```

**Try it end-to-end on your laptop:** see [LOCAL_TESTING.md](LOCAL_TESTING.md) — fire signed test webhooks with `scripts/send-clerk.mjs` / `scripts/send-stripe.mjs` and watch them flow (no real accounts needed).

## Run the built service

```bash
npm run build      # -> dist/index.js
npm start
# or the full stack (forwarder + redis):
docker compose up --build
```

## Endpoints

| Route | Purpose |
|---|---|
| `GET /health` | liveness |
| `GET /ready` | readiness — store reachable + which secrets are wired |
| `POST /hooks/clerk` | Clerk (Svix-signed) webhooks |
| `POST /hooks/stripe` | Stripe-signed webhooks |

## Configuration

Copy `.env.example` → `.env`. Everything is optional for local dev; fill in for real deployments.

| Var | Needed for |
|---|---|
| `POSTHOG_HOST`, `POSTHOG_PROJECT_API_KEY` | sending events to PostHog |
| `CLERK_WEBHOOK_SECRET` | verifying Clerk webhooks |
| `STRIPE_WEBHOOK_SECRET` | verifying Stripe webhooks |
| `STRIPE_SECRET_KEY` | `customers.retrieve` (identity resolution) |
| `REDIS_URL` | durable idempotency + cache (falls back to in-memory if unset) |

## Design notes

- **Fail closed:** a webhook route with no configured secret returns 503 rather than accepting unverified input.
- **Idempotency:** every webhook is deduped by its id (`svix-id` / Stripe `event.id`) via `SET NX EX`, so provider retries never double-send.
- **No production coupling:** identity comes from Stripe/Clerk directly, not from the production app's Redis or database.
