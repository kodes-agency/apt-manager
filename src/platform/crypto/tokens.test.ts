import { describe, expect, test } from 'vitest'
import { hashToken, newLinkToken, safeEqual } from './tokens'

const BASE64URL_32_BYTES = /^[A-Za-z0-9_-]{43}$/

describe('newLinkToken', () => {
  test('is 32 random bytes in base64url (43 characters, no padding)', () => {
    const token = newLinkToken()
    expect(token).toMatch(BASE64URL_32_BYTES)
    expect(Buffer.from(token, 'base64url')).toHaveLength(32)
  })

  test('is different each time', () => {
    const tokens = new Set(Array.from({ length: 1000 }, () => newLinkToken()))
    expect(tokens.size).toBe(1000)
  })
})

describe('hashToken', () => {
  test('is the lower-case hex SHA-256 of the token', () => {
    // SHA-256("abc"), the FIPS 180-2 test vector.
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })

  test('is stable for one token and differs between tokens', () => {
    const token = newLinkToken()
    expect(hashToken(token)).toBe(hashToken(token))
    expect(hashToken(token)).not.toBe(hashToken(newLinkToken()))
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('safeEqual', () => {
  test('is true only for identical strings', () => {
    expect(safeEqual('secret', 'secret')).toBe(true)
    expect(safeEqual('secret', 'Secret')).toBe(false)
    expect(safeEqual('', '')).toBe(true)
  })

  test('copes with different lengths', () => {
    expect(safeEqual('secret', 'secret-longer')).toBe(false)
    expect(safeEqual('', 'x')).toBe(false)
  })

  test('compares unicode by content', () => {
    expect(safeEqual('гост', 'гост')).toBe(true)
    expect(safeEqual('гост', 'гостт')).toBe(false)
  })
})
