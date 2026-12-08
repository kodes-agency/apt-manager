import { describe, expect, test } from 'vitest'
import { newId } from './ids'

const UUID_V7 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('newId', () => {
  test('is a lower-case UUID version 7', () => {
    expect(newId()).toMatch(UUID_V7)
  })

  test('is different each time', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newId()))
    expect(ids.size).toBe(1000)
  })

  test('ids made later sort after earlier ones, even within one millisecond', () => {
    const ids = Array.from({ length: 1000 }, () => newId())
    expect([...ids].sort()).toEqual(ids)
  })

  test('sorts by creation time across milliseconds', async () => {
    const first = newId()
    await new Promise((resolve) => setTimeout(resolve, 5))
    const second = newId()
    expect(first < second).toBe(true)
  })
})
