import { createClerkClient } from '@clerk/backend'
import { config } from '../config.js'
import { logger } from '../logger.js'

/**
 * Clerk backend client — only used for the identity email fallback. Disabled
 * (returns null) when CLERK_SECRET_KEY isn't configured, so the service still
 * works without it (the primary path is Stripe `metadata.clerkUserId`).
 */
const clerk = config.CLERK_SECRET_KEY ? createClerkClient({ secretKey: config.CLERK_SECRET_KEY }) : null

export const clerkApiConfigured = clerk !== null

/** Find a Clerk user id by email address. Null if disabled or not found. */
export async function findClerkUserIdByEmail(email: string): Promise<string | null> {
  if (!clerk) return null
  try {
    const res = await clerk.users.getUserList({ emailAddress: [email], limit: 1 })
    const users = Array.isArray(res) ? res : res.data
    return users[0]?.id ?? null
  } catch (err) {
    logger.error({ err, email }, 'clerk email lookup failed')
    return null
  }
}
