import { describe, expect, test } from 'vitest'
import { requestIdOf } from './request-id'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

describe('requestIdOf', () => {
  test("keeps the edge's id when it is a short, plain token", () => {
    expect(requestIdOf('Ab12_cd-34.ef:56')).toBe('Ab12_cd-34.ef:56')
  })

  test('makes a new id when there is none, or the incoming one is unsafe', () => {
    for (const incoming of [
      null,
      '',
      'short',
      'x'.repeat(65),
      'has space in it',
      'quote"injected',
      'line\nbreak-here',
    ]) {
      expect(requestIdOf(incoming)).toMatch(UUID)
    }
  })

  test('a new id differs per request', () => {
    expect(requestIdOf(null)).not.toBe(requestIdOf(null))
  })
})
