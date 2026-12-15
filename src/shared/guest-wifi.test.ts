import { expect, test } from 'vitest'
import { validWifiNetwork, validWifiPassword } from './guest-wifi'

test('the Wi-Fi name limit counts UTF-8 bytes and keeps spaces', () => {
  expect(validWifiNetwork('Я'.repeat(16))).toBe(true)
  expect(validWifiNetwork('Я'.repeat(16) + ' ')).toBe(false)
  expect(validWifiNetwork('🌿'.repeat(8))).toBe(true)
  expect(validWifiNetwork('🌿'.repeat(9))).toBe(false)
})

test('Wi-Fi fields reject blank, multiline or invalid Unicode input before QR encoding', () => {
  for (const invalid of ['', ' ', 'a\nb', 'a\0b', 'a\ud800b']) {
    expect(validWifiNetwork(invalid)).toBe(false)
    expect(validWifiPassword(invalid)).toBe(false)
  }
  expect(validWifiPassword('a'.repeat(128))).toBe(true)
  expect(validWifiPassword('a'.repeat(129))).toBe(false)
})
