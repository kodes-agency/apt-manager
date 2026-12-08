import { describe, expect, test } from 'vitest'
import { aLink, aStay, now } from './fixtures.test-util'
import { linkState } from './link-state'
import { planExpiryUpdate } from './link-expiry'
import { resolveLink } from './resolve-link'

// aLink expires at the end of 11 Jan (Sofia): aStay leaves on 10 Jan, one grace day.
const base = Object.freeze({ link: aLink(), stay: aStay(), graceDays: 1 })

describe('planExpiryUpdate (H1: the expiry follows the stay)', () => {
  test('nothing to do when the expiry already matches the stay', () => {
    expect(planExpiryUpdate(base)).toEqual({
      ok: true,
      value: { action: 'none' },
    })
  })

  test('dates extended: the expiry moves later', () => {
    const stay = aStay({ departureOn: '2027-01-15' })
    expect(planExpiryUpdate({ ...base, stay })).toEqual({
      ok: true,
      value: {
        action: 'set_expiry',
        linkId: 'link-1',
        expiresAt: new Date('2027-01-16T21:59:59.999Z'),
      },
    })
  })

  test('dates shortened: the expiry moves earlier too', () => {
    const stay = aStay({ departureOn: '2027-01-09' })
    expect(planExpiryUpdate({ ...base, stay })).toEqual({
      ok: true,
      value: {
        action: 'set_expiry',
        linkId: 'link-1',
        expiresAt: new Date('2027-01-10T21:59:59.999Z'),
      },
    })
  })

  test('a late check-out override past the grace day moves it to the check-out (decision 106)', () => {
    const checkOutAt = new Date('2027-01-12T10:00:00Z')
    const result = planExpiryUpdate({ ...base, stay: aStay({ checkOutAt }) })
    expect(result).toEqual({
      ok: true,
      value: { action: 'set_expiry', linkId: 'link-1', expiresAt: checkOutAt },
    })
  })

  test('a link past its old expiry works again once the stay is extended (review sequence 1)', () => {
    const link = aLink({ expiresAt: new Date('2027-01-11T21:59:59.999Z') })
    const onTheFourteenth = new Date('2027-01-14T10:00:00Z')
    expect(linkState(link, onTheFourteenth)).toBe('expired')

    const result = planExpiryUpdate({
      link,
      stay: aStay({ departureOn: '2027-01-15' }),
      graceDays: 1,
    })
    if (!result.ok || result.value.action !== 'set_expiry') {
      throw new Error('expected set_expiry')
    }
    const moved = { ...link, expiresAt: result.value.expiresAt }
    expect(linkState(moved, onTheFourteenth)).toBe('active')
    expect(resolveLink(moved, onTheFourteenth).ok).toBe(true)
  })

  test('a held link follows the stay too', () => {
    const link = aLink({ revokeHeld: true })
    const stay = aStay({ status: 'cancelled', departureOn: '2027-01-12' })
    const result = planExpiryUpdate({ ...base, link, stay })
    expect(result.ok && result.value.action).toBe('set_expiry')
  })

  test('a revoked link is never touched', () => {
    const link = aLink({ revokedAt: now(), revokeReason: 'rotated' })
    const stay = aStay({ departureOn: '2027-01-15' })
    expect(planExpiryUpdate({ ...base, link, stay })).toEqual({
      ok: true,
      value: { action: 'none' },
    })
  })

  test('no link: nothing to do', () => {
    expect(planExpiryUpdate({ ...base, link: null })).toEqual({
      ok: true,
      value: { action: 'none' },
    })
  })

  test('refuses a link of another stay', () => {
    const link = aLink({ stayId: 'other' })
    expect(planExpiryUpdate({ ...base, link })).toEqual({
      ok: false,
      error: 'wrong_stay',
    })
  })

  test.each([-1, 0.5, Number.NaN])(
    'refuses grace days %s as a result, not a throw',
    (graceDays) => {
      expect(planExpiryUpdate({ ...base, graceDays })).toEqual({
        ok: false,
        error: 'invalid_grace_days',
      })
    },
  )

  test('does not change its input', () => {
    const link = aLink()
    planExpiryUpdate({
      ...base,
      link,
      stay: aStay({ departureOn: '2027-02-01' }),
    })
    expect(link.expiresAt.toISOString()).toBe('2027-01-11T21:59:59.999Z')
  })
})
