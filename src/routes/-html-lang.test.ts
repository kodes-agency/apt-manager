import { expect, test } from 'vitest'
import { htmlLangOf } from './-html-lang'

const guest = (locale: unknown) => ({
  routeId: '/s/$token',
  context: { shell: { kind: 'ok', locale } },
})

test('a guest page takes the guest language', () => {
  expect(htmlLangOf([{ routeId: '__root__', context: {} }, guest('bg')])).toBe(
    'bg-BG',
  )
  expect(htmlLangOf([guest('en')])).toBe('en-GB')
})

test.each([
  ['the admin', [{ routeId: '/admin', context: {} }]],
  ['no match', []],
  ['an unknown language', [guest('de')]],
  ['a context without a shell', [{ routeId: '/s/$token', context: {} }]],
  ['no context', [{ routeId: '/s/$token', context: undefined }]],
])('%s stays English', (_name, matches) => {
  expect(htmlLangOf(matches)).toBe('en')
})
