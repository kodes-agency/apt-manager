import { describe, expect, test } from 'vitest'
import { aLink, now } from './fixtures.test-util'
import { recordOpen } from './record-open'

describe('recordOpen', () => {
  test('first open sets both times', () => {
    expect(recordOpen(aLink(), now())).toEqual({
      firstOpenedAt: now(),
      lastOpenedAt: now(),
    })
  })

  test('later opens keep the first time and move the last', () => {
    const first = new Date('2027-01-01T08:00:00.000Z')
    const link = aLink({ firstOpenedAt: first, lastOpenedAt: first })
    expect(recordOpen(link, now())).toEqual({
      firstOpenedAt: first,
      lastOpenedAt: now(),
    })
  })

  test('does not change the link it was given', () => {
    const link = aLink()
    recordOpen(link, now())
    expect(link.firstOpenedAt).toBeNull()
  })
})
