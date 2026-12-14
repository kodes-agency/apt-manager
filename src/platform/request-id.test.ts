import { describe, expect, test } from 'vitest'
import { requestIdsOf } from './request-id'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

describe('requestIdsOf', () => {
  test('always makes its own id; a short, plain incoming id is kept apart as clientRequestId', () => {
    const ids = requestIdsOf('Ab12_cd-34.ef:56')
    expect(ids.requestId).toMatch(UUID)
    expect(ids.clientRequestId).toBe('Ab12_cd-34.ef:56')
  })

  test('an incoming id that looks like one of ours is still never used as ours', () => {
    const someoneElses = '0b9c1f2e-4a5d-4e6f-8a7b-9c0d1e2f3a4b'
    expect(requestIdsOf(someoneElses).requestId).not.toBe(someoneElses)
  })

  test('no clientRequestId when there is none, or the incoming one is unsafe', () => {
    for (const incoming of [
      null,
      '',
      'short',
      'x'.repeat(65),
      'has space in it',
      'quote"injected',
      'line\nbreak-here',
    ]) {
      const ids = requestIdsOf(incoming)
      expect(ids.requestId).toMatch(UUID)
      expect(ids).not.toHaveProperty('clientRequestId')
    }
  })

  test('a new id differs per request', () => {
    expect(requestIdsOf(null).requestId).not.toBe(requestIdsOf(null).requestId)
  })
})
