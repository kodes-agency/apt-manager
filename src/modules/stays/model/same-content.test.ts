import { describe, expect, test } from 'vitest'
import { STAY_CONTENT_KEYS, sameStayContent } from './same-content'
import { later, stored } from './apply.fixtures'

describe('sameStayContent (is an equal-modifiedTime message a re-delivery?)', () => {
  test('covers every stay fact except the row id and the sync time', () => {
    expect([...STAY_CONTENT_KEYS, 'id', 'lastSyncedAt'].sort()).toEqual(
      Object.keys(stored()).sort(),
    )
  })

  test('the same booking applied twice, at other times and with another row id, is the same content', () => {
    const a = stored()
    const b = { ...stored(), id: 'other-id', lastSyncedAt: later.now }
    expect(sameStayContent(a, b)).toBe(true)
  })

  test('equal instants in different Date objects are the same', () => {
    const a = stored()
    const b = { ...a, beds24ModifiedAt: new Date(a.beds24ModifiedAt.getTime()) }
    expect(sameStayContent(a, b)).toBe(true)
  })

  test.each([
    ['numAdult', { numAdult: 5 }],
    ['departureOn', { departureOn: '2027-01-20' }],
    ['beds24LinkItemId', { beds24LinkItemId: 55 }],
    ['leadName', { leadName: 'Maria Ivanova' }],
    ['checkOutAt', { checkOutAt: new Date('2027-01-12T12:00:00Z') }],
    ['noShowAt', { noShowAt: later.now }],
    ['beds24SubStatus', { beds24SubStatus: 'noShow' }],
  ] as const)('a different %s is new content', (_key, patch) => {
    expect(sameStayContent(stored(), { ...stored(), ...patch })).toBe(false)
  })
})
