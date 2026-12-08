// Request signing for the SwitchBot Open API v1.1 (README "How to Sign?"). The README prose says to upper-case an
// HMAC of token + t, but every code sample (and the API) uses Base64(HMAC-SHA256(secret, token + t + nonce)); this
// follows the code samples, as docs/research/esti-switchbot.md 2.1 recommends.
import { createHmac } from 'node:crypto'

export interface SignInput {
  readonly token: string
  readonly secret: string
  /** Milliseconds since the epoch (the 13-digit `t` header). */
  readonly t: number
  /** A random UUID per request. */
  readonly nonce: string
}

export interface SignedHeaders {
  readonly Authorization: string
  readonly sign: string
  readonly t: string
  readonly nonce: string
}

export function signedHeaders(input: SignInput): SignedHeaders {
  const t = String(Math.trunc(input.t))
  const sign = createHmac('sha256', input.secret)
    .update(`${input.token}${t}${input.nonce}`)
    .digest('base64')
  return { Authorization: input.token, sign, t, nonce: input.nonce }
}
