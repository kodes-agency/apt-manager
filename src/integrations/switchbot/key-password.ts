// Decrypts the `password` of a keypad `keyList` entry. The docs say only "encrypted with the developer secret key using
// the aes-128-cbc algorithm" with an `iv` field; they give neither the key derivation nor the encodings.
// guessed: key = the 32-character hex secret decoded to 16 bytes, iv = hex, password = Base64, PKCS#7 padding. Taken
// from a third-party client (hsakoh/switchbot-mqtt, KeypadModal.razor), not from SwitchBot; P0.1 step 3 confirms it.
// guessed: two fallbacks in case the guess is half right: a 16-character secret used as UTF-8 bytes, and a Base64 iv.
// A result counts only if it is a 6-12 digit PIN, so a wrong key cannot yield a plausible-looking PIN by accident.
// Never throws: any failure is null, and nothing about the failure is logged.
import { createDecipheriv } from 'node:crypto'

const AES_128_KEY_BYTES = 16
const AES_BLOCK_BYTES = 16
const HEX_KEY = /^[0-9a-fA-F]{32}$/
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const PIN = /^[0-9]{6,12}$/

function keyCandidates(secret: string): readonly Buffer[] {
  const utf8 = Buffer.from(secret, 'utf8')
  const hexKey = HEX_KEY.test(secret) ? [Buffer.from(secret, 'hex')] : []
  const textKey = utf8.length === AES_128_KEY_BYTES ? [utf8] : []
  return [...hexKey, ...textKey]
}

function ivBytes(iv: string): Buffer | null {
  if (HEX_KEY.test(iv)) return Buffer.from(iv, 'hex')
  if (!BASE64.test(iv)) return null
  const bytes = Buffer.from(iv, 'base64')
  return bytes.length === AES_BLOCK_BYTES ? bytes : null
}

function cipherBytes(password: string): Buffer | null {
  if (!BASE64.test(password)) return null
  const bytes = Buffer.from(password, 'base64')
  const isWholeBlocks = bytes.length > 0 && bytes.length % AES_BLOCK_BYTES === 0
  return isWholeBlocks ? bytes : null
}

function tryDecrypt(text: Buffer, key: Buffer, iv: Buffer): string | null {
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, iv)
    const plain = Buffer.concat([decipher.update(text), decipher.final()])
    const pin = plain.toString('utf8')
    return PIN.test(pin) ? pin : null
  } catch {
    // Bad padding means a wrong key or a damaged value; the caller treats the PIN as unknown.
    return null
  }
}

/** The plain PIN of a keyList entry, or null when it cannot be decrypted to a 6-12 digit PIN. */
export function decryptKeyPassword(
  password: string,
  iv: string,
  secret: string,
): string | null {
  const text = cipherBytes(password)
  const ivValue = ivBytes(iv)
  if (text === null || ivValue === null) return null
  for (const key of keyCandidates(secret)) {
    const pin = tryDecrypt(text, key, ivValue)
    if (pin !== null) return pin
  }
  return null
}
