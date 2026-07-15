// Sign + POST a sample Clerk (Svix) webhook to a locally-running forwarder.
// Usage:  CLERK_WEBHOOK_SECRET=whsec_... node scripts/send-clerk.mjs [event.type]
//   e.g.  node scripts/send-clerk.mjs user.created
//         node scripts/send-clerk.mjs session.created
import { Webhook } from 'svix'

const secret = process.env.CLERK_WEBHOOK_SECRET
if (!secret) {
  console.error('Set CLERK_WEBHOOK_SECRET (must match the running forwarder).')
  process.exit(1)
}
const target = process.env.TARGET ?? 'http://localhost:8080'
const type = process.argv[2] ?? 'user.created'

const data = type.startsWith('session')
  ? { id: 'sess_local', user_id: 'user_local_1' }
  : {
      id: 'user_local_1',
      first_name: 'Local',
      last_name: 'Tester',
      primary_email_address_id: 'idn_1',
      email_addresses: [{ id: 'idn_1', email_address: 'local@test.dev' }],
    }

const payload = JSON.stringify({ type, data })
const id = 'msg_local_' + Math.random().toString(36).slice(2)
const timestamp = new Date()
const signature = new Webhook(secret).sign(id, timestamp, payload)

const res = await fetch(`${target}/hooks/clerk`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'svix-id': id,
    'svix-timestamp': Math.floor(timestamp.getTime() / 1000).toString(),
    'svix-signature': signature,
  },
  body: payload,
})
console.log(`clerk ${type} ->`, res.status, await res.text())
