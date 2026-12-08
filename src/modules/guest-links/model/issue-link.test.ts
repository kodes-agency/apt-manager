import { describe, expect, test } from 'vitest'
import { hashToken } from '#/platform/crypto/tokens'
import { issueLink } from './issue-link'

const INPUT = Object.freeze({
  stayId: 'stay-1',
  departureOn: '2027-01-10',
  checkOutAt: null,
  graceDays: 1,
  origin: 'https://stay.example.com',
})

describe('issueLink', () => {
  test('makes a token, its hash, the url and the expiry', () => {
    const result = issueLink(INPUT)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const { record, secret } = result.value
    expect(secret.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(record.tokenHash).toBe(hashToken(secret.token))
    expect(secret.url).toBe(`https://stay.example.com/s/${secret.token}`)
    expect(record.expiresAt.toISOString()).toBe('2027-01-11T21:59:59.999Z')
    expect(record.stayId).toBe('stay-1')
  })

  test('the record carries no token or url: the secret has to be picked out on purpose (L1)', () => {
    const result = issueLink(INPUT)
    if (!result.ok) throw new Error('expected ok')
    const { record, secret } = result.value
    expect(Object.keys(record)).not.toContain('token')
    expect(Object.keys(record)).not.toContain('url')
    expect(JSON.stringify(record)).not.toContain(secret.token)
    expect(Object.keys(result.value).sort()).toEqual(['record', 'secret'])
  })

  test('a late check-out past the end of the grace day moves the expiry to it (D2)', () => {
    const checkOutAt = new Date('2027-01-12T10:00:00Z')
    const result = issueLink({ ...INPUT, checkOutAt })
    if (!result.ok) throw new Error('expected ok')
    expect(result.value.record.expiresAt).toEqual(checkOutAt)
  })

  test('starts unrevoked, unwritten and unopened', () => {
    const result = issueLink(INPUT)
    if (!result.ok) throw new Error('expected ok')
    expect(result.value.record).toMatchObject({
      revokedAt: null,
      revokeReason: null,
      revokeHeld: false,
      writtenAt: null,
      writeAttempts: 0,
      lastWriteError: null,
      firstOpenedAt: null,
      lastOpenedAt: null,
    })
  })

  test('two links never share a token or id', () => {
    const a = issueLink(INPUT)
    const b = issueLink(INPUT)
    if (!a.ok || !b.ok) throw new Error('expected ok')
    expect(a.value.secret.token).not.toBe(b.value.secret.token)
    expect(a.value.record.id).not.toBe(b.value.record.id)
  })

  test('refuses a bad origin', () => {
    expect(issueLink({ ...INPUT, origin: 'http://example.com' })).toEqual({
      ok: false,
      error: 'invalid_origin',
    })
  })

  test.each([-1, 0.5, Number.NaN, 2 ** 60])(
    'refuses grace days %s',
    (graceDays) => {
      expect(issueLink({ ...INPUT, graceDays })).toEqual({
        ok: false,
        error: 'invalid_grace_days',
      })
    },
  )
})
