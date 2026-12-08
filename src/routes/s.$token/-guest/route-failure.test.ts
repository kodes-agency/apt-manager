import { describe, expect, test } from 'vitest'
import { guestStayPathOf, isGuestPath, localeForFailure } from './route-failure'

describe('which pages are guest pages', () => {
  test('the stay link and every page under it', () => {
    expect(isGuestPath('/s/abc')).toBe(true)
    expect(isGuestPath('/s/abc/access')).toBe(true)
    expect(isGuestPath('/s/abc/guides/wifi')).toBe(true)
  })

  test('nothing else', () => {
    expect(isGuestPath('/')).toBe(false)
    expect(isGuestPath('/admin/esti')).toBe(false)
    expect(isGuestPath('/sx/abc')).toBe(false)
    expect(isGuestPath('/s')).toBe(false)
  })
})

describe('the way back to the stay page', () => {
  test('is the link itself, whatever page of it failed', () => {
    expect(guestStayPathOf('/s/abc/access')).toBe('/s/abc')
    expect(guestStayPathOf('/s/abc')).toBe('/s/abc')
  })

  test('is null outside the guest pages', () => {
    expect(guestStayPathOf('/admin')).toBeNull()
  })
})

describe('the language of an error page that has no layout around it', () => {
  test('the ?lang= choice wins', () => {
    expect(localeForFailure('bg', ['en-GB'])).toBe('bg')
    expect(localeForFailure('en', ['bg-BG'])).toBe('en')
  })

  test('otherwise the first browser language we have', () => {
    expect(localeForFailure(undefined, ['bg-BG', 'en'])).toBe('bg')
    expect(localeForFailure(undefined, ['de', 'en'])).toBe('en')
  })

  test('English when nothing is known', () => {
    expect(localeForFailure(undefined, [])).toBe('en')
    expect(localeForFailure('xx', undefined)).toBe('en')
  })
})
