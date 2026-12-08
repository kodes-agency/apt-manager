import { createCipheriv } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { decryptKeyPassword } from './key-password'

const SECRET = '00112233445566778899aabbccddeeff'
const IV_HEX = '0f0e0d0c0b0a09080706050403020100'

/** Encrypts the way this test reads the docs: AES-128-CBC, key = hex secret, IV = hex `iv`, Base64 text. */
function encryptAsSwitchBot(pin: string, key: Buffer, iv: Buffer): string {
  const cipher = createCipheriv('aes-128-cbc', key, iv)
  return Buffer.concat([cipher.update(pin, 'utf8'), cipher.final()]).toString(
    'base64',
  )
}

const hex = (value: string): Buffer => Buffer.from(value, 'hex')

describe('decryptKeyPassword', () => {
  test('decrypts an AES-128-CBC password with the hex secret as key and the hex iv', () => {
    const password = encryptAsSwitchBot('48213597', hex(SECRET), hex(IV_HEX))

    expect(decryptKeyPassword(password, IV_HEX, SECRET)).toBe('48213597')
  })

  test('handles 6- and 12-digit PINs (the API range)', () => {
    for (const pin of ['123456', '123456789012']) {
      const password = encryptAsSwitchBot(pin, hex(SECRET), hex(IV_HEX))
      expect(decryptKeyPassword(password, IV_HEX, SECRET)).toBe(pin)
    }
  })

  test('accepts an iv sent as Base64 instead of hex', () => {
    const password = encryptAsSwitchBot('48213597', hex(SECRET), hex(IV_HEX))

    expect(
      decryptKeyPassword(password, hex(IV_HEX).toString('base64'), SECRET),
    ).toBe('48213597')
  })

  test('accepts a 16-character secret used as UTF-8 key bytes', () => {
    const textSecret = 'sixteen-chars-ok'
    const password = encryptAsSwitchBot(
      '55667788',
      Buffer.from(textSecret, 'utf8'),
      hex(IV_HEX),
    )

    expect(decryptKeyPassword(password, IV_HEX, textSecret)).toBe('55667788')
  })

  test('returns null when the password was encrypted with another key', () => {
    const other = hex('ffeeddccbbaa99887766554433221100')
    const password = encryptAsSwitchBot('48213597', other, hex(IV_HEX))

    expect(decryptKeyPassword(password, IV_HEX, SECRET)).toBeNull()
  })

  test('returns null when the plaintext is not a 6-12 digit PIN', () => {
    for (const plain of ['12345', '1234567890123', 'abcdefgh', '']) {
      const password = encryptAsSwitchBot(plain, hex(SECRET), hex(IV_HEX))
      expect(decryptKeyPassword(password, IV_HEX, SECRET)).toBeNull()
    }
  })

  test.each([
    ['empty password', '', IV_HEX],
    ['password not Base64 of whole blocks', 'AAAA', IV_HEX],
    ['garbage password', '%%%not base64%%%', IV_HEX],
    ['iv too short', 'AAAAAAAAAAAAAAAAAAAAAA==', '0f0e'],
    ['iv not hex or Base64', 'AAAAAAAAAAAAAAAAAAAAAA==', 'zz'.repeat(16)],
    ['empty iv', 'AAAAAAAAAAAAAAAAAAAAAA==', ''],
  ])('returns null, never throws, for %s', (_label, password, iv) => {
    expect(decryptKeyPassword(password, iv, SECRET)).toBeNull()
  })

  test('returns null for a secret that gives no 16-byte key', () => {
    const password = encryptAsSwitchBot('48213597', hex(SECRET), hex(IV_HEX))

    expect(decryptKeyPassword(password, IV_HEX, 'short')).toBeNull()
    expect(decryptKeyPassword(password, IV_HEX, '')).toBeNull()
  })
})
