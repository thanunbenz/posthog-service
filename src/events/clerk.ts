import { type CaptureInput, compact, str } from './types.js'

/** Minimal shape of a Clerk webhook envelope. */
export interface ClerkEvent {
  type: string
  data: Record<string, unknown>
}

/** Pick the user's primary email (falling back to the first one). */
function primaryEmail(data: Record<string, unknown>): string | undefined {
  const list = data['email_addresses']
  if (!Array.isArray(list) || list.length === 0) return undefined
  const primaryId = str(data, 'primary_email_address_id')
  const primary = primaryId ? list.find((e) => str(e, 'id') === primaryId) : undefined
  return str(primary ?? list[0], 'email_address')
}

/** Person properties shared by user.created / user.updated. */
function userTraits(data: Record<string, unknown>): Record<string, unknown> {
  const first = str(data, 'first_name')
  const last = str(data, 'last_name')
  const name = [first, last].filter(Boolean).join(' ') || undefined
  return compact({
    email: primaryEmail(data),
    first_name: first,
    last_name: last,
    name,
  })
}

/**
 * Map a Clerk webhook into zero or more PostHog captures. Pure + side-effect
 * free so it's trivially testable. Unknown event types return [].
 *
 * `distinctId` is always the Clerk user id — the same id used everywhere else
 * (Stripe resolution, client-side identify) so all events merge into one person.
 */
export function clerkCaptures(evt: ClerkEvent): CaptureInput[] {
  const { type, data } = evt

  switch (type) {
    case 'user.created': {
      const distinctId = str(data, 'id')
      if (!distinctId) return []
      const traits = userTraits(data)
      return [{ distinctId, event: 'signed_up', properties: traits, $set: traits }]
    }

    case 'user.updated': {
      const distinctId = str(data, 'id')
      if (!distinctId) return []
      return [{ distinctId, event: 'user_updated', $set: userTraits(data) }]
    }

    case 'session.created': {
      const distinctId = str(data, 'user_id')
      if (!distinctId) return []
      return [{ distinctId, event: 'logged_in' }]
    }

    case 'user.deleted': {
      const distinctId = str(data, 'id')
      if (!distinctId) return []
      return [{ distinctId, event: 'account_deleted' }]
    }

    default:
      return []
  }
}
