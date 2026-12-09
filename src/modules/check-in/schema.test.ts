import { describe, expect, test } from 'vitest'
import { CITIZENSHIP_GROUP_BY_PRECEDENCE } from '#/shared/countries'
import {
  CHECK_IN_STATUSES,
  CITIZENSHIP_GROUPS,
  GUEST_ENTRY_METHODS,
  GUEST_STATUSES,
} from './model/code-lists'

describe('check-in status lists', () => {
  test('the citizenship groups are the shared list, so the CHECK and the rules cannot drift', () => {
    expect(CITIZENSHIP_GROUPS).toBe(CITIZENSHIP_GROUP_BY_PRECEDENCE)
    expect(CITIZENSHIP_GROUPS).toEqual(['bg', 'eea_ch', 'oecd', 'other'])
  })

  test('the lists the CHECK constraints are built from', () => {
    expect(CHECK_IN_STATUSES).toEqual(['not_started', 'completed', 'released'])
    expect(GUEST_STATUSES).toEqual(['draft', 'confirmed'])
    expect(GUEST_ENTRY_METHODS).toEqual(['typed', 'scanned', 'owner'])
  })
})
