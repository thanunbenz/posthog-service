import { describe, expect, it } from 'vitest'
import { clerkCaptures } from '../src/events/clerk.js'

describe('clerkCaptures', () => {
  it('maps user.created -> signed_up with identity + traits', () => {
    const out = clerkCaptures({
      type: 'user.created',
      data: {
        id: 'user_abc',
        first_name: 'Ada',
        last_name: 'Lovelace',
        primary_email_address_id: 'idn_2',
        email_addresses: [
          { id: 'idn_1', email_address: 'old@x.com' },
          { id: 'idn_2', email_address: 'ada@x.com' },
        ],
      },
    })
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({
      distinctId: 'user_abc',
      event: 'signed_up',
      $set: { email: 'ada@x.com', name: 'Ada Lovelace' },
    })
  })

  it('picks the first email when no primary is set', () => {
    const out = clerkCaptures({
      type: 'user.created',
      data: { id: 'user_x', email_addresses: [{ id: 'idn_1', email_address: 'first@x.com' }] },
    })
    expect(out[0]?.$set).toMatchObject({ email: 'first@x.com' })
  })

  it('maps session.created -> logged_in using user_id', () => {
    const out = clerkCaptures({ type: 'session.created', data: { id: 'sess_1', user_id: 'user_abc' } })
    expect(out).toEqual([{ distinctId: 'user_abc', event: 'logged_in' }])
  })

  it('maps user.deleted -> account_deleted', () => {
    const out = clerkCaptures({ type: 'user.deleted', data: { id: 'user_abc', deleted: true } })
    expect(out).toEqual([{ distinctId: 'user_abc', event: 'account_deleted' }])
  })

  it('ignores unknown event types', () => {
    expect(clerkCaptures({ type: 'organization.created', data: { id: 'org_1' } })).toEqual([])
  })

  it('drops events with no resolvable user id', () => {
    expect(clerkCaptures({ type: 'user.created', data: {} })).toEqual([])
    expect(clerkCaptures({ type: 'session.created', data: { id: 'sess_1' } })).toEqual([])
  })
})
