import { describe, expect, test } from 'vitest'
import { wifiQr } from './wifi-qr'

describe('personal Wi-Fi QR codes', () => {
  test('keeps spaces, case and non-Latin text', () => {
    expect(wifiQr({ network: ' Дом 42 ', password: ' Pаss! 69 ' })).toBe(
      'WIFI:T:WPA;S: Дом 42 ;P: Pаss! 69 ;;',
    )
  })
  test('a delimiter or a pasted field stays inside its original field', () => {
    expect(
      wifiQr({ network: 'Guest;T:nopass;\\', password: 'a,"b:c;d\\e' }),
    ).toBe(String.raw`WIFI:T:WPA;S:Guest\;T\:nopass\;\\;P:a\,\"b\:c\;d\\e;;`)
  })
})
