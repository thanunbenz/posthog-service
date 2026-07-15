# Client-side analytics (proxy injection) — Phase 5

Gets **pageviews / clicks / form interactions** into PostHog **without changing the app's code**, by injecting posthog-js at the front proxy instead of in the app.

```
user's browser ──► front proxy ──► app (proxy injects <script src="/_analytics.js">)
       │
       └──► PostHog (analytics.yourcompany.com)   ← events go straight here
```

This is separate from the forwarder service: **client events go browser → PostHog directly**, they do not pass through the forwarder. The forwarder only handles Clerk/Stripe webhooks.

## Files

| File | What it is |
|---|---|
| `analytics.js` | the injected script — loads posthog-js, autocaptures, and identifies the user from Clerk's `__session` cookie |
| `nginx-inject.conf` | example front-proxy config: serve the script + `sub_filter` it into HTML |

## Setup

1. In `analytics.js`, replace `__POSTHOG_KEY__` (a `phc_...` project key) and `__POSTHOG_HOST__` (e.g. `https://analytics.yourcompany.com`).
2. Put `analytics.js` on the proxy box (e.g. `/srv/analytics/analytics.js`).
3. Add the `location` blocks from `nginx-inject.conf` to the app's vhost and reload nginx.
4. Open the app, click around, and confirm events land in PostHog → Activity.

## How identity works (no app code)

posthog-js starts anonymous. The snippet reads Clerk's `__session` JWT cookie, decodes its `sub` claim (= the Clerk user id, e.g. `user_3EJB...`) and calls `posthog.identify(sub)`. That id is the **same** `distinctId` the forwarder uses for webhook events, so a user's page activity and their signup/payment events merge into one person.

## Caveats

- **Best-effort identify.** If the cookie name/shape changes or the user is logged out, client events stay anonymous — server-side (webhook) events remain the source of truth for identity.
- **gzip.** `sub_filter` can't rewrite compressed responses, so the config disables upstream gzip for HTML. Re-enable `gzip on;` at nginx if you want compressed delivery to the browser.
- **`person_profiles: 'identified_only'`** avoids creating profiles for anonymous visitors (keeps event volume/cost down).
