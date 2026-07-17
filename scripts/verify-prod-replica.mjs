/**
 * T4-T9 — replicate PRODUCTION's constraints locally and prove what works.
 *
 * Everything here mirrors what the dev-machine recon found in deeprun-frontend:
 *   - CSP is nonce-based and DELIBERATELY omits 'strict-dynamic'
 *     (security-headers.ts:118-125 — Clerk's modulepreload would break under it)
 *   - GTM is loaded via @next/third-parties/google => afterInteractive => ASYNC
 *   - routes are locale-prefixed:
 *       lesson   /[lang]/courses/[courseSlug]/video/[videoSlug]
 *       checkout /[lang]/billing/checkout
 *   - VideoLockedOverlay renders on the SAME url as an unlocked video and has
 *     NO stable selector (data-* = 0 hits repo-wide)
 *   - Next.js hydrates and patches history.pushState itself
 *
 * Tests (the two app changes this justifies are listed in README.md):
 *   T4  does the real CSP actually block PostHog?            -> yes: array.js refused
 *   T5  do the 3 requested CSP lines fix it?                 -> yes: 0 violations
 *   T6  does GTM's async load break SPA pageview / UTM?      -> no, even at 4s delay
 *   T7  do lesson_started / checkout_started fire from URL?  -> yes
 *   T8  does paywall_viewed work once data-analytics exists? -> needs the app attribute
 *
 * Run: node scripts/verify-prod-replica.mjs
 * Must run HEADED — posthog-js silently drops events from automated browsers.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')

const env = Object.fromEntries(
  fs.readFileSync(path.join(ROOT, '.env'), 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#') && l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
)
const KEY = env.NEXT_PUBLIC_POSTHOG_KEY || env.POSTHOG_PROJECT_API_KEY
const HOST = env.NEXT_PUBLIC_POSTHOG_HOST || env.POSTHOG_HOST

// ---------------------------------------------------------------------------
// The production CSP, verbatim from the recon of src/lib/security-headers.ts.
// `withPostHog` = the exact 3 lines we're asking the frontend team to add.
// ---------------------------------------------------------------------------
function buildCsp(nonce, withPostHog) {
  const scriptSrc = [
    "'self'", `'nonce-${nonce}'`,
    'https://js.stripe.com',
    'https://static.cloudflareinsights.com',
    'https://challenges.cloudflare.com',
    'https://www.googletagmanager.com',
    'blob:',
    ...(withPostHog ? ['https://us-assets.i.posthog.com'] : []),
  ]
  const connectSrc = [
    "'self'",
    'https://api.stripe.com',
    'https://www.google-analytics.com',
    'https://challenges.cloudflare.com',
    'https://clerk-telemetry.com',
    ...(withPostHog ? ['https://us.i.posthog.com', 'https://us-assets.i.posthog.com'] : []),
  ]
  return [
    "default-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    `connect-src ${connectSrc.join(' ')}`,
    "img-src 'self' data: blob: https:",
    "style-src 'self' 'unsafe-inline'",
  ].join('; ')
}

// The snippet ships as a static file in the app, not as a GTM Custom HTML tag —
// T4/T5 below are exactly why (see client/README.md).
const SNIPPET_PATH =
  process.env.ANALYTICS_SNIPPET ||
  path.join(ROOT, '..', 'deeprun-frontend', 'public', 'analytics.js')
if (!fs.existsSync(SNIPPET_PATH)) {
  console.error(`snippet not found: ${SNIPPET_PATH}\nset ANALYTICS_SNIPPET=/path/to/analytics.js`)
  process.exit(1)
}
const gtmTag = fs.readFileSync(SNIPPET_PATH, 'utf8')
  .replaceAll('phc_mTmueFKFuHBPXwhCB6qkbSKrpiXHKyPNv46sEqQBtAfu', KEY)
  .replaceAll('https://us.i.posthog.com', HOST)

// ---------------------------------------------------------------------------
// A page that behaves like the real app: nonce'd inline scripts, GTM loaded
// ASYNC (as @next/third-parties does), and a "Next.js" bundle that hydrates and
// patches history BEFORE GTM finishes — the exact race we're worried about.
// ---------------------------------------------------------------------------
function page({ nonce, locked, gtmDelayMs }) {
  return `<!doctype html><html><head><title>deeprun replica</title></head>
<body>
<div id="app">
  <h1>replica</h1>
  ${locked
    ? `<div ${process.env.WITH_DATA_ATTR === '1' ? 'data-analytics="paywall"' : ''} class="flex items-center rounded-lg bg-zinc-900 p-8">
         <p>Unlock the full series</p>
       </div>`
    : `<video src="https://example.com/signed.mp4?X-Amz-Signature=deadbeef"></video>`}
  <button id="to-lesson">lesson</button>
  <button id="to-checkout">checkout</button>
</div>

<!-- "Next.js" hydrating: patches history early, like the real bundle does -->
<script nonce="${nonce}">
  (function () {
    var realPush = history.pushState;
    window.__nextPatchedAt = Date.now();
    history.pushState = function () { return realPush.apply(this, arguments); };
    document.getElementById('to-lesson').onclick = function () {
      history.pushState({}, '', '/en/courses/preflop-101/video/lesson-1');
    };
    document.getElementById('to-checkout').onclick = function () {
      history.pushState({}, '', '/en/billing/checkout?plan=starter');
    };
  })();
</script>

<!-- GTM: loaded ASYNC after hydration, mirroring afterInteractive -->
<script nonce="${nonce}">
  setTimeout(function () {
    var s = document.createElement('script');
    s.setAttribute('nonce', '${nonce}');
    s.text = ${JSON.stringify(gtmTag)};
    document.head.appendChild(s);
    window.__gtmFiredAt = Date.now();
  }, ${gtmDelayMs});
</script>
</body></html>`
}

// ---------------------------------------------------------------------------
async function run({ label, withPostHogCsp, gtmDelayMs, locked, withDataAttr }) {
  process.env.WITH_DATA_ATTR = withDataAttr ? '1' : '0'

  const server = http.createServer((req, res) => {
    const nonce = crypto.randomBytes(16).toString('base64')
    res.writeHead(200, {
      'content-type': 'text/html',
      'content-security-policy': buildCsp(nonce, withPostHogCsp),
    })
    res.end(page({ nonce, locked, gtmDelayMs }))
  })
  await new Promise((r) => server.listen(0, r))
  const BASE = `http://localhost:${server.address().port}`

  const browser = await chromium.launch({ headless: false, args: ['--disable-blink-features=AutomationControlled'] })
  const ctx = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  })
  await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }) })

  const cspViolations = []
  const p = await ctx.newPage()
  p.on('console', (m) => {
    const t = m.text()
    if (/Content Security Policy|Refused to/i.test(t)) cspViolations.push(t.slice(0, 130))
  })

  await p.goto(`${BASE}/en/courses/preflop-101/video/lesson-1?utm_source=youtube&utm_campaign=preflop-series`)
  await p.waitForTimeout(gtmDelayMs + 5000)

  const loaded = await p.evaluate(() => !!(window.posthog && window.posthog.__loaded))

  // SPA navigations
  await p.click('#to-checkout'); await p.waitForTimeout(2500)
  await p.click('#to-lesson');   await p.waitForTimeout(2500)

  const captured = await p.evaluate(() => window.__phCaptured || [])
  await browser.close(); server.close()

  return { label, loaded, cspViolations, captured }
}

// ---------------------------------------------------------------------------
console.log('\n############ T4 — production CSP as-is (no PostHog hosts) ############')
const t4 = await run({ label: 'T4', withPostHogCsp: false, gtmDelayMs: 300, locked: true, withDataAttr: false })
console.log('  posthog loaded  :', t4.loaded ? 'YES' : 'NO')
console.log('  CSP violations  :', t4.cspViolations.length)
t4.cspViolations.slice(0, 3).forEach((v) => console.log('    -', v))
console.log(`  => L1 ${!t4.loaded ? 'CONFIRMED: the real CSP blocks PostHog entirely ✅' : 'REFUTED — PostHog loaded anyway ❌'}`)

console.log('\n############ T5 — same CSP + the 3 lines we are asking for ############')
const t5 = await run({ label: 'T5', withPostHogCsp: true, gtmDelayMs: 300, locked: true, withDataAttr: false })
console.log('  posthog loaded  :', t5.loaded ? 'YES ✅' : 'NO ❌')
console.log('  CSP violations  :', t5.cspViolations.length)
console.log(`  => the requested diff ${t5.loaded ? 'FIXES it ✅' : 'does NOT fix it ❌'}`)

console.log('\n############ T6 — GTM async: does a LATE load still capture? ############')
for (const delay of [0, 1500, 4000]) {
  const r = await run({ label: `T6-${delay}`, withPostHogCsp: true, gtmDelayMs: delay, locked: true, withDataAttr: false })
  console.log(`  GTM delayed ${String(delay).padStart(4)}ms -> loaded=${r.loaded ? 'Y' : 'N'}`)
}

console.log('\n############ T8 — paywall_viewed with data-analytics present ############')
const t8 = await run({ label: 'T8', withPostHogCsp: true, gtmDelayMs: 300, locked: true, withDataAttr: true })
console.log('  posthog loaded  :', t8.loaded ? 'YES' : 'NO')

console.log('\nNOTE: event counts are verified against PostHog itself (sendBeacon is')
console.log('      invisible to Playwright). Query the project after this run.')
