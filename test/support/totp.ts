// RFC 6238 codes (SHA-1, 6 digits, 30 s), as an authenticator app makes them from a setup key. Tests only.
import { createHmac } from 'node:crypto'

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const PERIOD_SECONDS = 30
const DIGITS = 6

export function base32Decode(text: string): Buffer {
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const char of text.replace(/=+$/, '').toUpperCase()) {
    const index = BASE32.indexOf(char)
    if (index < 0) throw new Error('Not base32')
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

export function totpCode(base32Secret: string, now = Date.now()): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / PERIOD_SECONDS)))
  const hmac = createHmac('sha1', base32Decode(base32Secret))
    .update(counter)
    .digest()
  const offset = hmac[hmac.length - 1] & 0x0f
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS
  return String(code).padStart(DIGITS, '0')
}

/** The setup key inside an otpauth:// URI. */
export function secretFromUri(uri: string): string {
  const secret = new URL(uri).searchParams.get('secret')
  if (!secret) throw new Error('No secret in the URI')
  return secret
}

/** A 6-digit code that is valid in none of the periods Better Auth accepts (the current one and one either side). */
export function wrongTotpCode(base32Secret: string, now = Date.now()): string {
  const valid = new Set(
    [-1, 0, 1].map((step) =>
      totpCode(base32Secret, now + step * PERIOD_SECONDS * 1000),
    ),
  )
  let candidate = 0
  while (valid.has(String(candidate).padStart(DIGITS, '0'))) candidate += 1
  return String(candidate).padStart(DIGITS, '0')
}
