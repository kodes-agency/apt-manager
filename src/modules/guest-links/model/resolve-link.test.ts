import { describe, expect, test } from 'vitest'
import { aLink, now } from './fixtures.test-util'
import { GENERIC_UNAVAILABLE, resolveLink } from './resolve-link'

const LATER = new Date(now().getTime() + 1000)
const EARLIER = new Date(now().getTime() - 1000)

describe('resolveLink', () => {
  test('gives the stay for an active link', () => {
    const result = resolveLink(aLink({ expiresAt: LATER }), now())
    expect(result).toEqual({
      ok: true,
      value: { stayId: 'stay-1', held: false },
    })
  })

  test('a held link still opens, flagged so the page can show the notice', () => {
    const result = resolveLink(
      aLink({ expiresAt: LATER, revokeHeld: true }),
      now(),
    )
    expect(result).toEqual({
      ok: true,
      value: { stayId: 'stay-1', held: true },
    })
  })

  test('unknown token: no row', () => {
    expect(resolveLink(null, now())).toEqual({ ok: false, error: 'unknown' })
  })

  test('revoked, whatever the reason', () => {
    for (const reason of ['rotated', 'cancelled'] as const) {
      const link = aLink({
        expiresAt: LATER,
        revokedAt: EARLIER,
        revokeReason: reason,
      })
      expect(resolveLink(link, now())).toEqual({ ok: false, error: 'revoked' })
    }
  })

  test('expired', () => {
    expect(resolveLink(aLink({ expiresAt: EARLIER }), now())).toEqual({
      ok: false,
      error: 'expired',
    })
  })

  test('revoked and expired reports revoked', () => {
    const link = aLink({
      expiresAt: EARLIER,
      revokedAt: EARLIER,
      revokeReason: 'rotated',
    })
    expect(resolveLink(link, now())).toEqual({ ok: false, error: 'revoked' })
  })

  test('one generic public answer exists for all failures', () => {
    expect(GENERIC_UNAVAILABLE).toBe('link_unavailable')
  })
})
