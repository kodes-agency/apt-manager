import { createHmac } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { signedHeaders } from './signing'

const TOKEN = 'fixture-token-not-real'
const SECRET = '00112233445566778899aabbccddeeff'
const T = 1_765_180_800_123
const NONCE = '3f2b6a52-1d6e-4c55-9a3b-7c1b0e5f9d21'
const VECTOR_ABC1N = 'Lzr+05HKlUz/otTQ3kFnEtW7XXYSvctlNEBAqu78X/A='

/** The README's Node sample, written out again here so the test does not share code with the adapter. */
function documentedSign(
  token: string,
  secret: string,
  t: number,
  nonce: string,
): string {
  return createHmac('sha256', secret)
    .update(token + String(t) + nonce)
    .digest('base64')
}

describe('signedHeaders', () => {
  test('signs token + t + nonce with HMAC-SHA256 of the secret, Base64 (README code samples)', () => {
    const headers = signedHeaders({
      token: TOKEN,
      secret: SECRET,
      t: T,
      nonce: NONCE,
    })

    expect(headers.sign).toBe(documentedSign(TOKEN, SECRET, T, NONCE))
  })

  test('matches a fixed vector, so a change to the algorithm cannot slip through', () => {
    const headers = signedHeaders({
      token: 'abc',
      secret: 'def',
      t: 1,
      nonce: 'n',
    })

    // base64(HMAC-SHA256(key "def", "abc1n")), computed once with openssl:
    // printf 'abc1n' | openssl dgst -sha256 -hmac def -binary | base64
    expect(headers.sign).toBe(VECTOR_ABC1N)
  })

  test('sends Authorization (the token), t as 13-digit milliseconds and the nonce', () => {
    const headers = signedHeaders({
      token: TOKEN,
      secret: SECRET,
      t: T,
      nonce: NONCE,
    })

    expect(headers).toEqual({
      Authorization: TOKEN,
      sign: expect.any(String) as unknown,
      t: '1765180800123',
      nonce: NONCE,
    })
    expect(headers.t).toMatch(/^[0-9]{13}$/)
  })

  test('the secret itself is never a header value', () => {
    const headers = signedHeaders({
      token: TOKEN,
      secret: SECRET,
      t: T,
      nonce: NONCE,
    })

    expect(Object.values(headers)).not.toContain(SECRET)
  })

  test('a different nonce gives a different signature', () => {
    const a = signedHeaders({ token: TOKEN, secret: SECRET, t: T, nonce: 'a' })
    const b = signedHeaders({ token: TOKEN, secret: SECRET, t: T, nonce: 'b' })

    expect(a.sign).not.toBe(b.sign)
  })
})
