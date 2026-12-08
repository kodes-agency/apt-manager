import { describe, expect, test } from 'vitest'
import { aLink, now } from './fixtures.test-util'
import { isPastExpiry, linkState } from './link-state'

const AFTER = new Date(now().getTime() + 1)
const BEFORE = new Date(now().getTime() - 1)

describe('linkState', () => {
  test('active before expiry', () => {
    expect(linkState(aLink({ expiresAt: AFTER }), now())).toBe('active')
  })

  test('still active at the very last millisecond', () => {
    expect(linkState(aLink({ expiresAt: now() }), now())).toBe('active')
  })

  test('expired one millisecond later', () => {
    expect(linkState(aLink({ expiresAt: BEFORE }), now())).toBe('expired')
  })

  test('revoked: rotated', () => {
    const link = aLink({ revokedAt: BEFORE, revokeReason: 'rotated' })
    expect(linkState(link, now())).toBe('revoked_rotated')
  })

  test('revoked: cancelled', () => {
    const link = aLink({ revokedAt: BEFORE, revokeReason: 'cancelled' })
    expect(linkState(link, now())).toBe('revoked_cancelled')
  })

  test('revocation wins over expiry', () => {
    const link = aLink({
      expiresAt: BEFORE,
      revokedAt: BEFORE,
      revokeReason: 'rotated',
    })
    expect(linkState(link, now())).toBe('revoked_rotated')
  })

  test('held while not revoked and not expired', () => {
    expect(
      linkState(aLink({ revokeHeld: true, expiresAt: AFTER }), now()),
    ).toBe('held')
  })

  test('a held link expires like any other', () => {
    expect(
      linkState(aLink({ revokeHeld: true, expiresAt: BEFORE }), now()),
    ).toBe('expired')
  })
})

describe('isPastExpiry', () => {
  test('is false at the expiry instant and true after', () => {
    expect(isPastExpiry(aLink({ expiresAt: now() }), now())).toBe(false)
    expect(isPastExpiry(aLink({ expiresAt: BEFORE }), now())).toBe(true)
  })
})
