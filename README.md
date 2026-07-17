# Analytics Forwarder

Forwards **Clerk** and **Stripe** webhooks into **PostHog Cloud**. The browser side lives in
the app as `deeprun-frontend/public/analytics.js` — **not** a GTM tag: the app's CSP omits
`'strict-dynamic'` (it would break Clerk), so inline scripts GTM injects are refused. See
[client/](client/).

- **Stack:** TypeScript · Express · Redis (idempotency + identity cache) · posthog-node
- **Identity:** `distinctId` = Clerk user id. Stripe events resolve via `customer.metadata.clerkUserId`.
- **Deploy:** a container behind the edge proxy at `hooks.<domain>`; PostHog itself is Cloud (US).

## The `deeprun-frontend` side

All applied on `feat/posthog-analytics-hooks` (pending commit + deploy), and verified end to end
in a real browser against the real CSP: `$pageview` ×2 across an SPA route change,
`utm_source=youtube`, `lesson_started`, 0 violations from `/analytics.js`.

| Change | Why it is load-bearing |
|---|---|
| `public/analytics.js` + `<script src="/analytics.js">` in `[lang]/layout.tsx` | The snippet ships as a same-origin file, **not** a GTM Custom HTML tag — GTM injects those inline, and the CSP refuses inline scripts. See [client/](client/). |
| CSP — `src/lib/security-headers.ts` | `us-assets.i.posthog.com` in `script-src` (serves `array.js`), both hosts in `connect-src` (ingest). Without it PostHog is blocked 100% — no pageviews, no UTM, no attribution. |
| Locale redirect — `src/proxy.ts` | `/analytics.js` excluded from the matcher; otherwise it 307s to `/en/analytics.js` and never executes. |
| Paywall marker — `video-locked-overlay.tsx` | `data-analytics="paywall"`; the overlay renders on the *same URL* as an unlocked video, so the funnel would lose the `lesson_started → paywall_viewed` drop-off. |
| Consent — `src/lib/consent.ts`, `consent-banner.tsx` | Analytics is opt-in (PRD §6.10 + risk §10): nothing loads until accepted. |

**Still open (ops, no code):**

- ⬜ Commit + deploy the `deeprun-frontend` changes.
- ⬜ Confirm `NEXT_PUBLIC_GTM_ID` is set in the prod GitHub Environment (`.env.example` has it
  commented). This no longer affects PostHog — only GTM's own tags.
- ⬜ Build the funnel + dashboards in PostHog, using the **real** event names below.

## Event names (use these, not the PRD's)

`$pageview` · `signed_up` (not `sign_up`) · `logged_in` · `lesson_started` · `paywall_viewed` ·
`checkout_started` · `subscription_started` · `subscription_cancelled` (not `canceled`) ·
`payment_succeeded` · `payment_refunded`

Browser (`/analytics.js`): `$pageview`, `$autocapture`, `lesson_started`, `checkout_started`,
`paywall_viewed`. Server (this service): everything else — no app change needed.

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
