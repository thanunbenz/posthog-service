import { stripe } from './stripe.js'
import { findClerkUserIdByEmail } from './clerk.js'
import { logger } from '../logger.js'
import type { Store } from '../store/index.js'

/** How long to cache a resolved cus_ -> user_ mapping (customers rarely change). */
const CACHE_TTL_SECONDS = 60 * 60 * 24 * 30

export type ResolveClerkUserId = (customerId: string) => Promise<string | null>

/** Given a Stripe customer id, fetch `metadata.clerkUserId`. Null if missing/deleted. */
type RetrieveClerkId = (customerId: string) => Promise<string | null>

/**
 * Resolve a Stripe customer id to a Clerk user id, cache-first.
 *
 * The mapping lives on the Stripe customer (`metadata.clerkUserId`, set by the
 * app at `customers.create`). We cache it so we don't hit the Stripe API on
 * every event for the same customer. `retrieve` is injected so this is testable
 * without a live Stripe key.
 */
export function createIdentityResolver(store: Store, retrieve: RetrieveClerkId): ResolveClerkUserId {
  return async (customerId: string): Promise<string | null> => {
    const cacheKey = `cus:${customerId}`
    const cached = await store.get(cacheKey)
    if (cached) return cached

    const clerkUserId = await retrieve(customerId)
    if (clerkUserId) await store.set(cacheKey, clerkUserId, CACHE_TTL_SECONDS)
    return clerkUserId
  }
}

/**
 * Production `retrieve`: reads `metadata.clerkUserId` from the live Stripe
 * customer (primary), falling back to a Clerk lookup by the customer's email
 * (only if CLERK_SECRET_KEY is configured). Null if neither resolves.
 */
export const retrieveClerkIdFromStripe: RetrieveClerkId = async (customerId) => {
  try {
    const customer = await stripe.customers.retrieve(customerId)
    if (customer.deleted) return null

    const id = customer.metadata?.['clerkUserId']
    if (typeof id === 'string' && id) return id

    // Fallback: match the Stripe customer's email to a Clerk user.
    if (customer.email) {
      const byEmail = await findClerkUserIdByEmail(customer.email)
      if (byEmail) {
        logger.info({ customerId }, 'resolved clerk id via email fallback')
        return byEmail
      }
    }
    return null
  } catch (err) {
    logger.error({ err, customerId }, 'failed to retrieve Stripe customer')
    return null
  }
}
