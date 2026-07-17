/**
 * T1 + T2 — empirical verification of the two assumptions the whole PRD rests on.
 *
 * T1 (go/no-go): does FIRST-TOUCH UTM survive?
 *   An ANONYMOUS visitor lands from a UTM link, leaves, comes back in a NEW
 *   browser session days later, signs up (identify) and pays. Does the person
 *   end up carrying $initial_utm_source = youtube so the paid conversion can be
 *   credited to the campaign?
 *
 * T2: does the injected snippet fire $pageview on SPA route changes?
 *
 * This drives the REAL shipped snippet (deeprun-frontend/public/analytics.js) in a
 * REAL browser and inspects what posthog-js puts on the wire — docs can't answer
 * this, only observation can.
 *
 * Must run HEADED: posthog-js has bot detection and silently drops every event
 * when it thinks it's automated — no error, no log, nothing on the wire.
 *
 * Run:  node scripts/verify-attribution.mjs
 * Needs: playwright (NODE_PATH may point at a scratch install) + .env with keys.
 */
import http from 'node:http'
import fs from 'node:fs'
import zlib from 'node:zlib'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')

// --- config from .env -------------------------------------------------------
const env = Object.fromEntries(
  fs.readFileSync(path.join(ROOT, '.env'), 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#') && l.includes('='))
    .map((l) => {
      const i = l.indexOf('=')
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()]
    })
)

// This test drives the BROWSER snippet, so it uses the client-side key/host
// (PRD §6.5 naming), falling back to the forwarder's legacy names.
const KEY = env.NEXT_PUBLIC_POSTHOG_KEY || env.POSTHOG_PROJECT_API_KEY
const HOST = env.NEXT_PUBLIC_POSTHOG_HOST || env.POSTHOG_HOST
if (!KEY || !HOST) {
  console.error('missing NEXT_PUBLIC_POSTHOG_KEY / NEXT_PUBLIC_POSTHOG_HOST in .env')
  process.exit(1)
}

const TEST_USER = `user_t1_${process.env.T1_RUN_ID || 'local'}`
const UTM = 'utm_source=youtube&utm_medium=video&utm_campaign=preflop-series&utm_content=description-link'

// --- serve a page with the REAL shipped snippet ------------------------------
// The snippet is a static file in the app (not a GTM Custom HTML tag — the app's
// CSP refuses inline scripts GTM injects; see client/README.md).
const SNIPPET_PATH =
  process.env.ANALYTICS_SNIPPET ||
  path.join(ROOT, '..', 'deeprun-frontend', 'public', 'analytics.js')
if (!fs.existsSync(SNIPPET_PATH)) {
  console.error(`snippet not found: ${SNIPPET_PATH}\nset ANALYTICS_SNIPPET=/path/to/analytics.js`)
  process.exit(1)
}
const snippet = fs.readFileSync(SNIPPET_PATH, 'utf8')
  .replaceAll('phc_mTmueFKFuHBPXwhCB6qkbSKrpiXHKyPNv46sEqQBtAfu', KEY)
  .replaceAll('https://us.i.posthog.com', HOST)

const page = (title) => `<!doctype html><html><head><title>${title}</title></head>
<body><h1>${title}</h1>
<button id="go">go to lesson</button>
<script>
  document.getElementById('go').onclick = function () {
    history.pushState({}, '', '/lesson/preflop-101');   // SPA route change (no reload)
    document.title = 'lesson';
  };
</script>
<script src="/_analytics.js"></script>
</body></html>`

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  if (url.pathname === '/_analytics.js') {
    res.writeHead(200, { 'content-type': 'application/javascript' }); return res.end(snippet)
  }
  res.writeHead(200, { 'content-type': 'text/html' }); res.end(page(url.pathname))
})
await new Promise((r) => server.listen(0, r))
const BASE = `http://localhost:${server.address().port}`

// --- capture what posthog-js actually sends ----------------------------------
const sent = []
function decode(buf, url) {
  if (!buf) return null
  try {
    let raw = buf
    if (buf[0] === 0x1f && buf[1] === 0x8b) raw = zlib.gunzipSync(buf)         // gzip-js
    let text = raw.toString('utf8')
    if (text.startsWith('data=')) text = decodeURIComponent(text.slice(5))     // form-encoded
    try { return JSON.parse(text) } catch {}
    try { return JSON.parse(Buffer.from(text, 'base64').toString('utf8')) } catch {}
    return { _undecoded: text.slice(0, 300), _url: url }
  } catch (e) { return { _err: e.message } }
}

function attach(ctx) {
  ctx.on('request', (req) => {
    if (!req.url().includes('posthog.com')) return
    if (req.method() !== 'POST') return
    const body = decode(req.postDataBuffer(), req.url())
    const batch = Array.isArray(body) ? body : body?.batch || [body]
    for (const e of batch) if (e && e.event) sent.push(e)
  })
}

// IMPORTANT: posthog-js has BOT DETECTION and silently drops every event when it
// thinks it's automated — no error, no log, nothing on the wire. Headless Chrome
// trips it even with navigator.webdriver and the UA masked. So this test must run
// HEADED. (Good news for prod data quality; a trap for anyone E2E-testing analytics.)
const browser = await chromium.launch({
  headless: false,
  args: ['--disable-blink-features=AutomationControlled'],
})
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

// ===== SESSION 1 — anonymous visitor arrives from the YouTube link ===========
console.log('\n=== SESSION 1: anonymous landing with UTM ===')
const ctx1 = await browser.newContext({ userAgent: UA })
await ctx1.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }) })
attach(ctx1)
const p1 = await ctx1.newPage()
await p1.goto(`${BASE}/courses?${UTM}`)
await p1.waitForTimeout(2500)

// T2 — SPA route change, no page reload
await p1.click('#go')
await p1.waitForTimeout(2500)

const storage = await ctx1.storageState()   // persist cookies/localStorage
await ctx1.close()

const s1 = sent.splice(0)
const pageviews1 = s1.filter((e) => e.event === '$pageview')
console.log(`events: ${s1.map((e) => e.event).join(', ') || '(none)'}`)
console.log(`$pageview count: ${pageviews1.length}  ${pageviews1.length >= 2 ? '✅ SPA route change captured' : '❌ only initial load'}`)
const utmOnEvent = pageviews1[0]?.properties?.utm_source
console.log(`utm_source on anonymous pageview: ${utmOnEvent || '(none)'}`)

// ===== SESSION 2 — "days later": brand-new session, NO utm in the URL ========
console.log('\n=== SESSION 2: returns days later (fresh session, no UTM), then signs up ===')
const ctx2 = await browser.newContext({ storageState: storage, userAgent: UA })   // same browser, later
await ctx2.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }) })
attach(ctx2)
const p2 = await ctx2.newPage()
await p2.goto(`${BASE}/pricing`)          // note: no ?utm_ params this time
await p2.waitForTimeout(2000)

// the user signs up -> the snippet would identify() from the Clerk cookie
await p2.evaluate((id) => window.posthog.identify(id), TEST_USER)
await p2.waitForTimeout(3000)
await ctx2.close()
await browser.close()
server.close()

const s2 = sent.splice(0)
console.log(`events: ${s2.map((e) => e.event).join(', ') || '(none)'}`)

// ===== THE VERDICT ==========================================================
const idEvent = s2.find((e) => e.event === '$identify') || s2.find((e) => e.properties?.$set_once)
const setOnce = idEvent?.properties?.$set_once || idEvent?.$set_once || {}
const initialUtm = setOnce.$initial_utm_source
const initialCampaign = setOnce.$initial_utm_campaign

console.log('\n--- $set_once sent at identify ---')
console.log(JSON.stringify(setOnce, null, 2))

// NOTE on T2: request interception under-counts, because posthog-js ships events
// via sendBeacon/fetch-keepalive which Playwright does not always surface. The
// authoritative check is PostHog itself — query for a $pageview whose $current_url
// is the pushState-only route (/lesson/...). It can only exist if the SPA route
// change was captured, since the browser never loads that URL directly.
const spaPageview = pageviews1.some((e) => String(e.properties?.$current_url || '').includes('/lesson/'))

console.log('\n========================================')
console.log('T1 — first-touch UTM survives      :', initialUtm === 'youtube' ? '✅ PASS' : '❌ FAIL')
console.log(`     $initial_utm_source  = ${initialUtm || '(missing)'}`)
console.log(`     $initial_utm_campaign= ${initialCampaign || '(missing)'}`)
console.log('T2 — SPA $pageview on route change :', spaPageview ? '✅ PASS' : '⚠️  not seen on the wire')
console.log('     (if ⚠️ , confirm in PostHog: a $pageview with $current_url=/lesson/... )')
console.log('========================================')
console.log(`\ndistinctId used: ${TEST_USER}`)

// ===== T3 — the actual PRD question =========================================
// The forwarder sends conversions server-side from a Stripe webhook, carrying
// only the Clerk user id — no UTM. Does that paid conversion still get credited
// to the campaign the visitor originally arrived from?
console.log('\n=== T3: server-side conversion (as the forwarder sends it) ===')
const { PostHog } = await import('posthog-node')
const phServer = new PostHog(KEY, { host: HOST, flushAt: 1, flushInterval: 0 })
phServer.capture({
  distinctId: TEST_USER,          // same person the browser identified — no UTM passed
  event: 'subscription_started',
  properties: { plan: 'pro', amount: 990, source: 't3-verification' },
})
await phServer.shutdown()
console.log(`sent subscription_started for ${TEST_USER} (no UTM attached)`)

// ---- ask PostHog whether the chain held -----------------------------------
const QKEY = env.POSTHOG_QUERY_KEY
const QHOST = env.POSTHOG_QUERY_HOST || 'https://us.posthog.com'
const PROJECT = env.POSTHOG_PROJECT_ID
if (!QKEY || !PROJECT) {
  console.log('\n(no POSTHOG_QUERY_KEY/POSTHOG_PROJECT_ID — skipping the automated T3 check)')
  process.exit(initialUtm === 'youtube' ? 0 : 1)
}

async function hogql(query) {
  const res = await fetch(`${QHOST}/api/projects/${PROJECT}/query/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${QKEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query } }),
  })
  const j = await res.json()
  if (j.error) throw new Error(j.error)
  return j.results || []
}

// Ingestion isn't instant — poll rather than guess a sleep. Note the PERSON
// property join lags behind the event itself, so a 60s window is not enough:
// the event lands first and person.$initial_utm_* resolves after. Give it ~3 min.
let rows = []
for (let i = 0; i < 36; i++) {
  await new Promise((r) => setTimeout(r, 5000))
  rows = await hogql(
    `SELECT event, person.properties.$initial_utm_source, person.properties.$initial_utm_campaign
     FROM events WHERE distinct_id = '${TEST_USER}' AND event = 'subscription_started' LIMIT 1`
  ).catch(() => [])
  if (rows.length) break
  process.stdout.write('.')
}
console.log('')

const [ev, personUtm, personCampaign] = rows[0] || []
const t3 = personUtm === 'youtube'

console.log('========================================')
console.log('T3 — paid conversion inherits campaign :', t3 ? '✅ PASS' : rows.length ? '❌ FAIL' : '⚠️  not ingested yet')
if (rows.length) {
  console.log(`     event  = ${ev}`)
  console.log(`     person.$initial_utm_source   = ${personUtm || '(missing)'}`)
  console.log(`     person.$initial_utm_campaign = ${personCampaign || '(missing)'}`)
}
console.log('========================================')
if (t3) {
  console.log('\n🎉 FULL CHAIN PROVEN: YouTube UTM link (anonymous) -> return visit days later')
  console.log('   -> signup/identify -> SERVER-SIDE payment with no UTM')
  console.log('   -> still attributed to utm_source=youtube / preflop-series.')
  console.log('   This is exactly what the PRD needs to answer "which content drives payers".')
}

process.exit(initialUtm === 'youtube' && t3 ? 0 : 1)
