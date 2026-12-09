import { describe, expect, test } from 'vitest'
import { SHORT_ID_PATTERN } from '#/shared/ids'
import { stored } from './apply.fixtures'
import { stayRecordOf } from './stay-record'

const EXTRA = Object.freeze({
  leftEarlyOn: null,
  estiPriceOverride: '45.50',
  fallbackShownAt: null,
  purgedAt: null,
  leadNameUnreadable: false,
  leadNameStored: false,
})

describe('stayRecordOf', () => {
  test('adds the short id from the Beds24 booking id (D1)', () => {
    const record = stayRecordOf(stored(), EXTRA)
    expect(record.shortId).toBe((81000001).toString(36))
    expect(record.shortId).toMatch(SHORT_ID_PATTERN)
  })

  test('keeps the stay facts and the extra columns as given', () => {
    const facts = stored({ subStatus: 'noShow' })
    const record = stayRecordOf(facts, EXTRA)
    expect(record).toMatchObject({ ...facts, ...EXTRA })
    expect(record.noShowBy).toBe('beds24')
  })

  test('does not change its inputs', () => {
    const facts = Object.freeze(stored())
    expect(() => stayRecordOf(facts, EXTRA)).not.toThrow()
    expect(facts).not.toHaveProperty('shortId')
  })
})
