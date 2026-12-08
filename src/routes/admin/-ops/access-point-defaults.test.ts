import { expect, test } from 'vitest'
import { defaultShowFrom } from './access-point-defaults'

test('plain instructions default to "always", so guests see the directions before check-in', () => {
  expect(defaultShowFrom('instructions')).toBe('always')
})

test('codes keep the old default: shown after check-in', () => {
  expect(defaultShowFrom('provider_code')).toBe('after_check_in')
  expect(defaultShowFrom('static_code')).toBe('after_check_in')
})
