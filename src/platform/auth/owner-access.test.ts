import { describe, expect, test } from 'vitest'
import { OwnerAccessError, checkOwnerAccess } from './owner-access'

const owner = { id: 'u1', email: 'owner@example.com', twoFactorEnabled: true }

describe('checkOwnerAccess', () => {
  test('lets the owner in once the authenticator app is set up', () => {
    expect(checkOwnerAccess({ user: owner })).toEqual({
      ok: true,
      owner: { id: 'u1', email: 'owner@example.com' },
    })
  })

  test('refuses a request without a session', () => {
    expect(checkOwnerAccess(null)).toEqual({
      ok: false,
      reason: 'no_session',
    })
  })

  test('refuses a password-only session until the authenticator app is set up', () => {
    for (const twoFactorEnabled of [false, null, undefined]) {
      expect(
        checkOwnerAccess({ user: { ...owner, twoFactorEnabled } }),
      ).toEqual({ ok: false, reason: 'second_factor_missing' })
    }
  })
})

describe('OwnerAccessError', () => {
  test('carries 401 for no session and 403 for a missing second factor', () => {
    expect(new OwnerAccessError('no_session').status).toBe(401)
    expect(new OwnerAccessError('second_factor_missing').status).toBe(403)
  })

  test('says nothing about the account in its message', () => {
    expect(new OwnerAccessError('no_session').message).toBe(
      'Owner sign-in required',
    )
  })
})
