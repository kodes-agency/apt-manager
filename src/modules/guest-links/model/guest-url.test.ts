import { describe, expect, test } from 'vitest'
import { buildGuestUrl, parseGuestOrigin } from './guest-url'

describe('parseGuestOrigin', () => {
  test.each([
    'https://stay.example.com',
    'https://stay.example.com:8443',
    'http://localhost',
    'http://localhost:3000',
  ])('accepts %s', (origin) => {
    expect(parseGuestOrigin(origin)).toEqual({ ok: true, value: origin })
  })

  test.each([
    '',
    'stay.example.com',
    'http://stay.example.com',
    'http://127.0.0.1:3000',
    'ftp://stay.example.com',
    'javascript:alert(1)',
    'https://stay.example.com/',
    'https://stay.example.com/app',
    'https://stay.example.com?x=1',
    'https://stay.example.com#top',
    'https://user:pw@stay.example.com',
    'https://STAY.example.com',
    'https://stay.example.com:443',
  ])('refuses %j', (origin) => {
    expect(parseGuestOrigin(origin)).toEqual({
      ok: false,
      error: 'invalid_origin',
    })
  })
})

describe('buildGuestUrl', () => {
  test('puts the token after /s/', () => {
    expect(buildGuestUrl('https://stay.example.com', 'abc-_123')).toEqual({
      ok: true,
      value: 'https://stay.example.com/s/abc-_123',
    })
  })

  test('refuses a bad origin', () => {
    expect(buildGuestUrl('http://example.com', 'abc')).toEqual({
      ok: false,
      error: 'invalid_origin',
    })
  })
})
