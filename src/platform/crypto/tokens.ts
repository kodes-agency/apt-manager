// Guest link tokens: 32 random bytes in the path /s/<token>; only their SHA-256 hash is stored, so a database leak
// gives no working links. Also the constant-time string compare used for tokens and webhook secrets.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

const LINK_TOKEN_BYTES = 32

/** A new guest link token: 32 random bytes, base64url without padding (43 characters, safe in a URL path). */
export function newLinkToken(): string {
  return randomBytes(LINK_TOKEN_BYTES).toString('base64url')
}

/**
 * The SHA-256 of a token as 64 lower-case hex characters, the form stored and looked up. Hex rather than base64url
 * so it reads the same as `sha256sum` and `encode(sha256(...), 'hex')` in Postgres when checking by hand.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

const digest = (value: string): Buffer =>
  createHash('sha256').update(value, 'utf8').digest()

/**
 * Are the two strings equal? Constant time for any lengths: both sides are hashed first, so timingSafeEqual always
 * gets 32 bytes and the time does not show how long the expected value is or where the first difference is.
 */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b))
}
