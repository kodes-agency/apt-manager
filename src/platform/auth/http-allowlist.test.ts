import { describe, expect, test } from 'vitest'
import { isAllowedAuthRequest } from './http-allowlist'

describe('isAllowedAuthRequest', () => {
  test('allows the endpoints the owner screens use', () => {
    for (const endpoint of [
      'sign-in/email',
      'sign-out',
      'get-session',
      'two-factor/verify-totp',
      'two-factor/verify-backup-code',
      'passkey/generate-authenticate-options',
      'passkey/verify-authentication',
      'passkey/generate-register-options',
      'passkey/verify-registration',
      'passkey/list-user-passkeys',
    ]) {
      expect(isAllowedAuthRequest(`/api/auth/${endpoint}`), endpoint).toBe(true)
    }
  })

  test('refuses everything else Better Auth would serve', () => {
    for (const endpoint of [
      'sign-up/email',
      'change-password',
      'update-user',
      'two-factor/disable',
      'two-factor/generate-backup-codes',
      'two-factor/get-totp-uri',
      'passkey/delete-passkey',
      'passkey/update-passkey',
      'list-sessions',
      'ok',
    ]) {
      expect(isAllowedAuthRequest(`/api/auth/${endpoint}`), endpoint).toBe(
        false,
      )
    }
  })

  test('takes a trailing slash like Better Auth, and fails closed on odd spellings', () => {
    expect(isAllowedAuthRequest('/api/auth/sign-in/email/')).toBe(true)
    expect(isAllowedAuthRequest('/api/auth/sign-in%2Femail')).toBe(false)
    expect(isAllowedAuthRequest('/api/auth/Sign-In/Email')).toBe(false)
    expect(isAllowedAuthRequest('/api/authsign-in/email')).toBe(false)
    expect(isAllowedAuthRequest('/sign-in/email')).toBe(false)
  })
})
