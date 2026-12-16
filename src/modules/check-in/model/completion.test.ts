import { describe, expect, test } from 'vitest'
import { evaluateCheckIn, guestCountStatus } from './completion'
import type { CompletionInput, GuestSummary } from './completion'

const lead = (overrides: Partial<GuestSummary> = {}): GuestSummary => ({
  isLead: true,
  status: 'confirmed',
  entryMethod: 'typed',
  ...overrides,
})
const companion = (overrides: Partial<GuestSummary> = {}): GuestSummary => ({
  isLead: false,
  status: 'confirmed',
  entryMethod: 'typed',
  ...overrides,
})
const input = (overrides: Partial<CompletionInput> = {}): CompletionInput => ({
  status: 'not_started',
  actor: 'guest',
  guests: [lead()],
  houseRulesAcceptedVersion: 3,
  currentHouseRulesVersion: 3,
  ...overrides,
})

describe('evaluateCheckIn: not_started', () => {
  test('completes once the lead guest is confirmed and the current house rules are accepted', () => {
    expect(evaluateCheckIn(input())).toEqual({
      status: 'completed',
      completedBy: 'guest',
      blockers: [],
    })
  })

  test('the other guests are not needed (decision 81)', () => {
    expect(evaluateCheckIn(input({ guests: [lead()] })).status).toBe(
      'completed',
    )
    expect(
      evaluateCheckIn(
        input({ guests: [lead(), companion({ status: 'draft' })] }),
      ).status,
    ).toBe('completed')
  })

  test('a draft lead guest blocks completion', () => {
    expect(
      evaluateCheckIn(input({ guests: [lead({ status: 'draft' })] })),
    ).toEqual({
      status: 'not_started',
      completedBy: null,
      blockers: ['lead_guest_not_confirmed'],
    })
  })

  test('a confirmed companion without a confirmed lead guest does not count', () => {
    const result = evaluateCheckIn(
      input({ guests: [lead({ status: 'draft' }), companion()] }),
    )
    expect(result.blockers).toEqual(['lead_guest_not_confirmed'])
  })

  test('no guests at all blocks completion', () => {
    expect(evaluateCheckIn(input({ guests: [] })).blockers).toEqual([
      'lead_guest_not_confirmed',
    ])
  })

  test('house rules not accepted block completion (decision 89)', () => {
    expect(evaluateCheckIn(input({ houseRulesAcceptedVersion: null }))).toEqual(
      {
        status: 'not_started',
        completedBy: null,
        blockers: ['house_rules_not_accepted'],
      },
    )
  })

  test('an older accepted version blocks until the guest accepts the current one', () => {
    expect(
      evaluateCheckIn(input({ houseRulesAcceptedVersion: 2 })).blockers,
    ).toEqual(['house_rules_outdated'])
  })

  test('both blockers are reported together', () => {
    const result = evaluateCheckIn(
      input({ guests: [], houseRulesAcceptedVersion: null }),
    )
    expect(result.blockers).toEqual([
      'lead_guest_not_confirmed',
      'house_rules_not_accepted',
    ])
  })

  test('with no house rules written yet there is nothing to accept', () => {
    const result = evaluateCheckIn(
      input({
        currentHouseRulesVersion: null,
        houseRulesAcceptedVersion: null,
      }),
    )
    expect(result.status).toBe('completed')
  })

  test('an owner entering the lead guest still needs the house rules', () => {
    const owner = [lead({ entryMethod: 'owner' })]
    expect(
      evaluateCheckIn(input({ actor: 'owner', guests: owner })).completedBy,
    ).toBe('owner')
    expect(
      evaluateCheckIn(input({ actor: 'guest', guests: owner })).completedBy,
    ).toBe('guest')
    expect(
      evaluateCheckIn(
        input({
          actor: 'owner',
          guests: owner,
          houseRulesAcceptedVersion: null,
        }),
      ).blockers,
    ).toEqual(['house_rules_not_accepted'])
  })

  test('a scanned lead guest counts as guest-completed', () => {
    expect(
      evaluateCheckIn(input({ guests: [lead({ entryMethod: 'scanned' })] }))
        .completedBy,
    ).toBe('guest')
  })
})

describe('evaluateCheckIn: released', () => {
  test('stays released while the lead guest is missing', () => {
    expect(evaluateCheckIn(input({ status: 'released', guests: [] }))).toEqual({
      status: 'released',
      completedBy: null,
      blockers: ['lead_guest_not_confirmed'],
    })
  })

  test('becomes completed by the owner when the owner enters the lead guest, without house rules', () => {
    const result = evaluateCheckIn(
      input({
        status: 'released',
        actor: 'owner',
        guests: [lead({ entryMethod: 'owner' })],
        houseRulesAcceptedVersion: null,
      }),
    )
    expect(result).toEqual({
      status: 'completed',
      completedBy: 'owner',
      blockers: [],
    })
  })

  test.each([
    [null, 'house_rules_not_accepted'],
    [2, 'house_rules_outdated'],
  ] as const)(
    'a guest finishing an owner-entered lead still needs the current house rules (%s)',
    (accepted, blocker) => {
      const mixed = input({
        status: 'released',
        actor: 'guest',
        guests: [lead({ entryMethod: 'owner' })],
        houseRulesAcceptedVersion: accepted,
      })
      expect(evaluateCheckIn(mixed)).toEqual({
        status: 'released',
        completedBy: null,
        blockers: [blocker],
      })
      expect(
        evaluateCheckIn({ ...mixed, houseRulesAcceptedVersion: 3 }),
      ).toEqual({ status: 'completed', completedBy: 'guest', blockers: [] })
    },
  )

  test('an owner finishing a guest-entered lead cannot bypass the house rules', () => {
    const mixed = input({
      status: 'released',
      actor: 'owner',
      houseRulesAcceptedVersion: null,
    })
    expect(evaluateCheckIn(mixed).blockers).toEqual([
      'house_rules_not_accepted',
    ])
    expect(
      evaluateCheckIn({ ...mixed, houseRulesAcceptedVersion: 3 }).completedBy,
    ).toBe('owner')
  })

  test('becomes completed by the guest when the lead guest checks in, which needs the house rules', () => {
    expect(evaluateCheckIn(input({ status: 'released' }))).toEqual({
      status: 'completed',
      completedBy: 'guest',
      blockers: [],
    })
    expect(
      evaluateCheckIn(
        input({ status: 'released', houseRulesAcceptedVersion: null }),
      ).status,
    ).toBe('released')
  })
})

describe('evaluateCheckIn: completed', () => {
  test('stays completed and reports no new completion, whatever happens to the guests later', () => {
    const result = evaluateCheckIn(
      input({
        status: 'completed',
        guests: [],
        houseRulesAcceptedVersion: 1,
        currentHouseRulesVersion: 9,
      }),
    )
    expect(result).toEqual({
      status: 'completed',
      completedBy: null,
      blockers: [],
    })
  })
})

describe('guestCountStatus', () => {
  const booking = { numAdult: 2, numChild: 1 }

  test('counts only confirmed guests against adults plus children', () => {
    const guests = [lead(), companion(), companion({ status: 'draft' })]
    expect(guestCountStatus(guests, booking)).toEqual({
      booked: 3,
      confirmed: 2,
      missing: 1,
      extra: 0,
    })
  })

  test('nothing is missing when everyone booked is confirmed', () => {
    const guests = [lead(), companion(), companion()]
    expect(guestCountStatus(guests, booking)).toEqual({
      booked: 3,
      confirmed: 3,
      missing: 0,
      extra: 0,
    })
  })

  test('more guests than booked is an extra count (a warning, not a block) and never a negative missing', () => {
    const guests = [lead(), companion(), companion(), companion()]
    expect(guestCountStatus(guests, booking)).toEqual({
      booked: 3,
      confirmed: 4,
      missing: 0,
      extra: 1,
    })
  })

  test('no guests at all: everyone is missing', () => {
    expect(guestCountStatus([], booking)).toEqual({
      booked: 3,
      confirmed: 0,
      missing: 3,
      extra: 0,
    })
  })

  test('handles a 10,000 guest list', () => {
    const guests = Array.from({ length: 10_000 }, () => companion())
    expect(guestCountStatus(guests, booking).extra).toBe(9_997)
  })
})
