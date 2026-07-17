# Analytics Forwarder

Forwards **Clerk** and **Stripe** webhooks into **PostHog Cloud**, and ships the client-side
tag (`client/gtm-tag.html`) that PostHog is loaded with via GTM.

- **Stack:** TypeScript · Express · Redis (idempotency + identity cache) · posthog-node
- **Identity:** `distinctId` = Clerk user id. Stripe events resolve via `customer.metadata.clerkUserId`.
- **Deploy:** a container behind the edge proxy at `hooks.<domain>`; PostHog itself is Cloud (US).

## Remaining to go live in `deeprun-frontend`

The two code changes below are **now applied** on the `dev` branch (pending commit + deploy).
Both are additive and both were already called for by the PRD (§6.5 and §5 C3) — not extra scope.

**1. CSP — `src/lib/security-headers.ts`** ✅ *applied.* Without it PostHog is blocked 100%:
no pageviews, no UTM, no attribution — not "degraded", zero. Added `POSTHOG_ASSETS` to
`script-src` and both `POSTHOG_INGEST` + `POSTHOG_ASSETS` to `connect-src`.

```diff
  script-src:  ... https://www.googletagmanager.com
+              https://us-assets.i.posthog.com
  connect-src: ... https://clerk-telemetry.com
+              https://us.i.posthog.com https://us-assets.i.posthog.com
```

Why it couldn't be worked around: the CSP is nonce-based and deliberately omits `strict-dynamic`,
so scripts GTM injects never inherit the nonce and are checked against the host allowlist.
**Proven locally:** `scripts/verify-prod-replica.mjs` reproduces the real CSP and shows the block,
then shows these lines fixing it (0 violations).

**2. Paywall marker — `.../video-locked-overlay/video-locked-overlay.tsx`** ✅ *applied.*
Added `data-analytics="paywall"` to the overlay root, and the `paywall_viewed` block in
`client/gtm-tag.html` is now enabled. `VideoLockedOverlay` renders on the *same URL* as an
unlocked video, so without this hook the funnel loses the `lesson_started → paywall_viewed`
drop-off — the exact insight the PRD is built around.

**Still open (ops, no code):**

- ⬜ Commit + deploy the two `deeprun-frontend` changes above.
- ⬜ Paste `client/gtm-tag.html` into GTM as a Custom HTML tag on the *Initialization - All Pages*
  trigger.
- ⬜ Confirm `NEXT_PUBLIC_GTM_ID` is set in the prod GitHub Environment (`.env.example` has it
  commented, so GTM may never load — silently disabling everything). No new env var is needed
  for PostHog: the key lives in the GTM tag, so **no Dockerfile / ci-cd.yml / GitHub vars changes.**
- ⬜ Add a cookie-consent gate before non-essential tags fire (PRD §6.10 + risk §10) — not yet done.

## What needs no app change

`page_view` (GTM) · `sign_up` (Clerk webhook) · `lesson_started` (URL `/[lang]/courses/*/video/*`) ·
`checkout_started` (URL `/[lang]/billing/checkout`) · `subscription_started` (Stripe webhook)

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
