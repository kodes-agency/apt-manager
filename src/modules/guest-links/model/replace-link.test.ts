import { describe, expect, test } from 'vitest'
import { aLink, aStay, now } from './fixtures.test-util'
import { planReplace } from './replace-link'

const ORIGIN = 'https://stay.example.com'
const base = Object.freeze({
  current: aLink(),
  stay: aStay(),
  infoItemId: 555,
  graceDays: 1,
  origin: ORIGIN,
  now: now(),
})

describe('planReplace', () => {
  test('revokes the old link as rotated and issues a new active one', () => {
    const result = planReplace(base)
    if (!result.ok) throw new Error('expected ok')
    const { revoke, record, secret } = result.value
    expect(revoke).toEqual({
      linkId: 'link-1',
      revokedAt: now(),
      reason: 'rotated',
    })
    expect(record.stayId).toBe('stay-1')
    expect(record.revokedAt).toBeNull()
    expect(record.writtenAt).toBeNull()
    expect(record.tokenHash).not.toBe(base.current.tokenHash)
    expect(secret.url.startsWith(`${ORIGIN}/s/`)).toBe(true)
    expect(record.expiresAt.toISOString()).toBe('2027-01-11T21:59:59.999Z')
  })

  test('keeps the secret apart from the new record (L1)', () => {
    const result = planReplace(base)
    if (!result.ok) throw new Error('expected ok')
    expect(Object.keys(result.value.record)).not.toContain('token')
    expect(Object.keys(result.value.record)).not.toContain('url')
  })

  test('tells the flow to update the same Beds24 info item', () => {
    const result = planReplace(base)
    if (!result.ok) throw new Error('expected ok')
    expect(result.value.write).toEqual({ kind: 'update', infoItemId: 555 })
  })

  test('with no stored info item the flow must look it up in Beds24 first, never create blindly (M1)', () => {
    const result = planReplace({ ...base, infoItemId: null })
    if (!result.ok) throw new Error('expected ok')
    expect(result.value.write).toEqual({ kind: 'look_up_first' })
  })

  test('a held link (its stay is cancelled) is refused: reinstate it first (L3)', () => {
    const current = aLink({ revokeHeld: true })
    expect(
      planReplace({ ...base, current, stay: aStay({ status: 'cancelled' }) }),
    ).toEqual({ ok: false, error: 'stay_not_confirmed' })
    expect(planReplace({ ...base, current })).toEqual({
      ok: false,
      error: 'not_active',
    })
  })

  test('the new link expires at a late check-out when that is later (D2)', () => {
    const checkOutAt = new Date('2027-01-12T10:00:00Z')
    const result = planReplace({ ...base, stay: aStay({ checkOutAt }) })
    if (!result.ok) throw new Error('expected ok')
    expect(result.value.record.expiresAt).toEqual(checkOutAt)
  })

  test('refuses a link that is already revoked', () => {
    const current = aLink({ revokedAt: now(), revokeReason: 'rotated' })
    expect(planReplace({ ...base, current })).toEqual({
      ok: false,
      error: 'not_active',
    })
  })

  test('refuses an expired link when the stay is over too', () => {
    const current = aLink({ expiresAt: new Date(now().getTime() - 1) })
    const over = aStay({ arrivalOn: '2027-01-01', departureOn: '2027-01-03' })
    expect(planReplace({ ...base, current, stay: over })).toEqual({
      ok: false,
      error: 'not_active',
    })
  })

  test('an expired, unrevoked link whose stay was extended can be replaced (H1)', () => {
    // Expired on its old dates; the stay now runs to 10 Jan, so a new link works again.
    const current = aLink({ expiresAt: new Date(now().getTime() - 1) })
    const result = planReplace({ ...base, current })
    if (!result.ok) throw new Error('expected ok')
    expect(result.value.record.expiresAt.toISOString()).toBe(
      '2027-01-11T21:59:59.999Z',
    )
  })

  test('refuses a link of another stay', () => {
    const current = aLink({ stayId: 'other' })
    expect(planReplace({ ...base, current })).toEqual({
      ok: false,
      error: 'wrong_stay',
    })
  })

  test('refuses a cancelled stay', () => {
    expect(
      planReplace({ ...base, stay: aStay({ status: 'cancelled' }) }),
    ).toEqual({
      ok: false,
      error: 'stay_not_confirmed',
    })
  })

  test('passes on a bad origin', () => {
    expect(planReplace({ ...base, origin: 'http://x.com' })).toEqual({
      ok: false,
      error: 'invalid_origin',
    })
  })
})
