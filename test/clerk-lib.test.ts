import { beforeAll, describe, expect, it } from 'vitest'

// No Clerk key -> the email fallback must gracefully disable, not throw.
process.env.NODE_ENV = 'test'
process.env.LOG_LEVEL = 'silent'
process.env.CLERK_SECRET_KEY = ''

let findClerkUserIdByEmail: typeof import('../src/lib/clerk.js').findClerkUserIdByEmail
let clerkApiConfigured: boolean

beforeAll(async () => {
  const mod = await import('../src/lib/clerk.js')
  findClerkUserIdByEmail = mod.findClerkUserIdByEmail
  clerkApiConfigured = mod.clerkApiConfigured
})

describe('clerk email fallback (disabled without a key)', () => {
  it('reports not configured', () => {
    expect(clerkApiConfigured).toBe(false)
  })

  it('returns null instead of throwing', async () => {
    expect(await findClerkUserIdByEmail('someone@example.com')).toBeNull()
  })
})
