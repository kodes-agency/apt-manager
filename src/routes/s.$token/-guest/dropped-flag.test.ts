import { expect, test } from 'vitest'
import { markDropped, wasDropped } from './dropped-flag'
import type { FlagStorage } from './dropped-flag'

function memory(): FlagStorage {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
  }
}

test('nothing is flagged until something was dropped; then any page of the tab sees it', () => {
  const storage = memory()
  expect(wasDropped(storage)).toBe(false)
  markDropped(storage)
  expect(wasDropped(storage)).toBe(true)
})

test('a missing or refusing storage never throws', () => {
  const refusing: FlagStorage = {
    getItem: () => {
      throw new Error('SecurityError')
    },
    setItem: () => {
      throw new Error('QuotaExceededError')
    },
  }
  expect(() => markDropped(undefined)).not.toThrow()
  expect(() => markDropped(refusing)).not.toThrow()
  expect(wasDropped(undefined)).toBe(false)
  expect(wasDropped(refusing)).toBe(false)
})
