import { expect, test } from 'vitest'
import { dialable } from './phone'

test('keeps the digits and the leading plus, drops spaces and punctuation', () => {
  expect(dialable('+359 (888) 123-456')).toBe('+359888123456')
})
