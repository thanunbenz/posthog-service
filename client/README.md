# Client-side tag — now lives in the app

The browser snippet is **`deeprun-frontend/public/analytics.js`**, loaded by
`src/app/[lang]/layout.tsx` as `<script src="/analytics.js">` once the visitor has
granted consent. It is not in this repo, and it is **not** a GTM tag.

## Why it isn't a GTM Custom HTML tag (the original plan)

`deeprun-frontend/src/lib/security-headers.ts` builds a **nonce-based CSP that
deliberately omits `'strict-dynamic'`** — Clerk loads sub-resources via
`<link rel="modulepreload">`, which does not participate in the strict-dynamic trust
chain, so enabling it would break auth.

Without `strict-dynamic`, everything GTM injects is judged on its own:

| What GTM injects | Verdict under the app's CSP |
|---|---|
| external `<script src>` | checked against the host allowlist — **can pass** |
| **inline `<script>`** | needs the per-request nonce, which GTM cannot know — **refused** |

A GTM Custom HTML tag is inline by nature, so PostHog would never boot. Verified in a
real browser under the production CSP: the inline injection is refused
(`script-src-elem <- inline`), an external script from an allowed host runs.

Served from our own origin, `/analytics.js` is an external script covered by `'self'`,
so it needs no CSP change of its own and no `strict-dynamic`.

## What still had to change in the app

- **CSP** — `us-assets.i.posthog.com` in `script-src` (the snippet loads `array.js` from
  there) and both PostHog hosts in `connect-src` (event ingest).
- **Locale redirect** — `/analytics.js` is excluded from the proxy matcher in `src/proxy.ts`;
  without it the request 307s to `/en/analytics.js` and the script never executes.
- **Paywall marker** — `data-analytics="paywall"` on `VideoLockedOverlay`, since it renders
  on the same URL as an unlocked video.
- **Consent** — analytics is opt-in (`src/lib/consent.ts`); nothing loads until accepted.

GTM itself is untouched and still loads (also consent-gated) for any other tags.

## Verifying

`scripts/verify-attribution.mjs` drives the real snippet in a real browser. Point it at a
different copy with `ANALYTICS_SNIPPET=/path/to/analytics.js` if the app lives elsewhere.
It must run **headed** — posthog-js silently drops every event from a browser it thinks is
automated.
