// What the owner may do with an alert, on the alerts page and the stay page alike.
import { describe, expect, test } from 'vitest'
import { ALERT_KINDS } from './code-lists'
import {
  OWNER_RESOLVABLE_KINDS,
  SOURCE_KINDS,
  isOwnerResolvable,
  ownerActionsFor,
} from './owner-actions'
import type { OwnerActionAlert } from './owner-actions'

const T0 = new Date('2026-12-10T08:00:00Z')

function alertOf(over: Partial<OwnerActionAlert> = {}): OwnerActionAlert {
  return {
    kind: 'code_unconfirmed',
    repeats: 1,
    acknowledgedAt: null,
    resolvedAt: null,
    ...over,
  }
}

describe('which kinds the owner may resolve', () => {
  test('exactly the kinds no check owns: the events', () => {
    const owned = new Set(Object.values(SOURCE_KINDS).flat())
    expect([...OWNER_RESOLVABLE_KINDS].sort()).toEqual(
      ALERT_KINDS.filter((k) => !owned.has(k)).sort(),
    )
    expect(OWNER_RESOLVABLE_KINDS).toEqual(
      expect.arrayContaining([
        'code_not_working',
        'code_changed',
        'problem_report',
        'lockbox_code_change',
        'near_stay_changed',
      ]),
    )
    expect(isOwnerResolvable('code_not_working')).toBe(true)
    expect(isOwnerResolvable('code_failed')).toBe(false)
  })
})

describe('ownerActionsFor', () => {
  test('an open mode-1 alert can be acknowledged once', () => {
    expect(ownerActionsFor(alertOf()).canAcknowledge).toBe(true)
    expect(
      ownerActionsFor(alertOf({ acknowledgedAt: T0 })).canAcknowledge,
    ).toBe(false)
  })

  test('a mode-2 alert repeats until resolved, so acknowledging would do nothing', () => {
    const actions = ownerActionsFor(alertOf({ repeats: 2 }))
    expect(actions.canAcknowledge).toBe(false)
    expect(actions.repeatsUntilResolved).toBe(true)
  })

  test('an alert that does not repeat has nothing to acknowledge', () => {
    expect(ownerActionsFor(alertOf({ repeats: 0 })).canAcknowledge).toBe(false)
  })

  test('only event kinds can be resolved by hand', () => {
    expect(
      ownerActionsFor(alertOf({ kind: 'code_not_working' })).canResolve,
    ).toBe(true)
    expect(ownerActionsFor(alertOf({ kind: 'code_failed' })).canResolve).toBe(
      false,
    )
  })

  test('a resolved alert offers nothing', () => {
    expect(
      ownerActionsFor(
        alertOf({ kind: 'code_not_working', repeats: 2, resolvedAt: T0 }),
      ),
    ).toEqual({
      canAcknowledge: false,
      canResolve: false,
      repeatsUntilResolved: false,
    })
  })
})
