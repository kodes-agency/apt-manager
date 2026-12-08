import { describe, expect, test } from 'vitest'
import {
  OwnerAccessError,
  checkOwnerAccess,
  ownerPageGate,
} from './owner-access'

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

  test('lets a password-only session in while the second factor is switched off', () => {
    const switchedOff = { requireSecondFactor: false }
    for (const twoFactorEnabled of [true, false, null, undefined]) {
      expect(
        checkOwnerAccess({ user: { ...owner, twoFactorEnabled } }, switchedOff),
      ).toEqual({
        ok: true,
        owner: { id: 'u1', email: 'owner@example.com' },
      })
    }
  })

  test('still refuses a request without a session while it is switched off', () => {
    expect(checkOwnerAccess(null, { requireSecondFactor: false })).toEqual({
      ok: false,
      reason: 'no_session',
    })
  })
})

describe('ownerPageGate', () => {
  const ready = {
    signedIn: true,
    secondFactorReady: true,
    secondFactorOff: false,
  }

  test('sends a visitor without a session to sign-in, even while it is switched off', () => {
    expect(ownerPageGate({ ...ready, signedIn: false })).toBe('sign_in')
    expect(
      ownerPageGate({ ...ready, signedIn: false, secondFactorOff: true }),
    ).toBe('sign_in')
  })

  test('opens the admin once the authenticator app is on', () => {
    expect(ownerPageGate(ready)).toBe('open')
  })

  test('keeps the owner on Security while the authenticator app is off', () => {
    expect(ownerPageGate({ ...ready, secondFactorReady: false })).toBe(
      'security_only',
    )
  })

  test('opens the admin without the authenticator app while it is switched off', () => {
    expect(
      ownerPageGate({
        signedIn: true,
        secondFactorReady: false,
        secondFactorOff: true,
      }),
    ).toBe('open')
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
