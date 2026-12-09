// Which addresses a link button may open: https pages, phone numbers and map points; nothing that runs code.
import { describe, expect, test } from 'vitest'
import { MAX_LINK_LENGTH, checkLinkUrl, isWebLink } from './link-safety'

describe('checkLinkUrl', () => {
  test.each([
    'https://maps.app.goo.gl/AbC123',
    'https://www.google.com/maps/search/?api=1&query=42.6977,23.3219',
    'https://maps.apple.com/?ll=42.6977,23.3219&q=Elegance%20Expo',
    'https://example.com/path#anchor',
    'tel:+359888123456',
    'tel:+359 888 123 456',
    'tel:0888-123-456',
    'geo:42.6977,23.3219',
    'geo:-33.8688,151.2093?z=16',
  ])('accepts %s', (url) => {
    expect(checkLinkUrl(url)).toEqual({ ok: true, value: url })
  })

  test('trims spaces around the address', () => {
    expect(checkLinkUrl('  https://example.com/  ')).toEqual({
      ok: true,
      value: 'https://example.com/',
    })
  })

  test.each([
    ['javascript', 'javascript:alert(1)'],
    ['javascript in upper case', 'JavaScript:alert(1)'],
    ['javascript with spaces', ' javascript:alert(1)'],
    ['javascript with a tab inside', 'java\tscript:alert(1)'],
    ['data', 'data:text/html,<script>alert(1)</script>'],
    ['vbscript', 'vbscript:msgbox(1)'],
    ['plain http', 'http://example.com'],
    ['file', 'file:///etc/passwd'],
    ['mailto', 'mailto:host@example.com'],
    ['sms', 'sms:+359888123456'],
    ['a relative path', '/admin'],
    ['a protocol-relative address', '//evil.example'],
    ['no scheme', 'example.com'],
    ['credentials in the address', 'https://user:pass@example.com'],
    ['an empty host', 'https:///path'],
    ['a space in the host', 'https://exa mple.com'],
    ['a newline', 'https://example.com/\nx'],
    ['letters in a phone number', 'tel:+359-CALL-NOW'],
    ['a script in a phone number', 'tel:javascript:alert(1)'],
    ['an empty phone number', 'tel:'],
    ['a geo point with text', 'geo:somewhere'],
    ['a geo point out of range', 'geo:123,23'],
    ['a geo query with text', 'geo:42.69,23.32?q=<b>'],
    ['nothing', ''],
  ])('refuses %s', (_label, url) => {
    expect(checkLinkUrl(url).ok).toBe(false)
  })

  test('refuses an address over the length cap', () => {
    const long = `https://example.com/${'a'.repeat(MAX_LINK_LENGTH)}`
    expect(checkLinkUrl(long).ok).toBe(false)
  })
})

describe('isWebLink', () => {
  test('a web page opens in a new tab; a phone number or a map point opens its app', () => {
    expect(isWebLink('https://maps.example.com/?q=1')).toBe(true)
    expect(isWebLink('tel:+359 88 123 4567')).toBe(false)
    expect(isWebLink('geo:42.69,23.32')).toBe(false)
  })
})
