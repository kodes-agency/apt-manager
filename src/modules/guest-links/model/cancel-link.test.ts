import { describe, expect, test } from 'vitest'
import { aLink, aStay, now } from './fixtures.test-util'
import { planCancellation, planReinstate, planReleaseHeld } from './cancel-link'

describe('planCancellation', () => {
  test('revokes an active link as cancelled', () => {
    expect(
      planCancellation({ link: aLink(), codeProtected: false, now: now() }),
    ).toEqual({
      action: 'revoke',
      linkId: 'link-1',
      revokedAt: now(),
      reason: 'cancelled',
    })
  })

  test('holds the link when the code is protected', () => {
    expect(
      planCancellation({ link: aLink(), codeProtected: true, now: now() }),
    ).toEqual({
      action: 'revoke_held',
      linkId: 'link-1',
    })
  })

  test('holding twice is the same answer', () => {
    const link = aLink({ revokeHeld: true })
    expect(planCancellation({ link, codeProtected: true, now: now() })).toEqual(
      {
        action: 'revoke_held',
        linkId: 'link-1',
      },
    )
  })

  test('a held link whose code is no longer protected is revoked', () => {
    const link = aLink({ revokeHeld: true })
    expect(
      planCancellation({ link, codeProtected: false, now: now() }).action,
    ).toBe('revoke')
  })

  test('nothing to do for a link that is already revoked', () => {
    const link = aLink({ revokedAt: now(), revokeReason: 'rotated' })
    expect(planCancellation({ link, codeProtected: true, now: now() })).toEqual(
      {
        action: 'none',
      },
    )
  })
})

describe('planReleaseHeld', () => {
  test('"Revoke now" revokes a held link as cancelled', () => {
    expect(
      planReleaseHeld({ link: aLink({ revokeHeld: true }), now: now() }),
    ).toEqual({
      action: 'revoke',
      linkId: 'link-1',
      revokedAt: now(),
      reason: 'cancelled',
    })
  })

  test('does nothing for a link that is not held', () => {
    expect(planReleaseHeld({ link: aLink(), now: now() })).toEqual({
      action: 'none',
    })
  })

  test('does nothing for a link that is already revoked', () => {
    const link = aLink({
      revokeHeld: true,
      revokedAt: now(),
      revokeReason: 'cancelled',
    })
    expect(planReleaseHeld({ link, now: now() })).toEqual({ action: 'none' })
  })
})

describe('planReinstate (cancelled stay booked again, M3)', () => {
  const booked = aStay({ status: 'confirmed' })

  test('a held link is kept with the same token: only the hold is lifted', () => {
    const link = aLink({ revokeHeld: true })
    expect(planReinstate({ link, stay: booked })).toEqual({
      action: 'unhold',
      linkId: 'link-1',
    })
  })

  test('a revoked link means a new link is issued', () => {
    const link = aLink({ revokedAt: now(), revokeReason: 'cancelled' })
    expect(planReinstate({ link, stay: booked })).toEqual({ action: 'issue' })
  })

  test('no link at all means a new link is issued', () => {
    expect(planReinstate({ link: null, stay: booked })).toEqual({
      action: 'issue',
    })
  })

  test('a link that is neither held nor revoked is left alone', () => {
    expect(planReinstate({ link: aLink(), stay: booked })).toEqual({
      action: 'none',
    })
  })

  test('a stay reinstated as pending (request, inquiry) gets nothing yet', () => {
    const pending = aStay({ status: 'pending' })
    expect(
      planReinstate({ link: aLink({ revokeHeld: true }), stay: pending }),
    ).toEqual({ action: 'none' })
    expect(planReinstate({ link: null, stay: pending })).toEqual({
      action: 'none',
    })
  })
})
