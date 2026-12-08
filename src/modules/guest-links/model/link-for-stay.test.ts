import { describe, expect, test } from 'vitest'
import { decideApply } from '#/modules/stays'
import type { ApplyContext, BookingSnapshot, StayFacts } from '#/modules/stays'
import { aLink, aStay, now } from './fixtures.test-util'
import { planExpiryUpdate } from './link-expiry'
import { linkState } from './link-state'
import { planLinkForStay } from './link-for-stay'
import type { LinkForStayInput, LinkStatusPlan } from './link-for-stay'
import type { GuestLinkRecord, StayForLink } from './types'

const base: LinkForStayInput = Object.freeze({
  stay: aStay(),
  link: aLink(),
  codeProtected: false,
  graceDays: 1,
  now: now(),
})

const plan = (overrides: Partial<LinkForStayInput>): LinkStatusPlan => {
  const result = planLinkForStay({ ...base, ...overrides })
  if (!result.ok) throw new Error(`expected ok, got ${result.error}`)
  return result.value
}

const revoked = (): GuestLinkRecord =>
  aLink({ revokedAt: now(), revokeReason: 'cancelled' })

describe('planLinkForStay: a booked stay', () => {
  test('without any link gets a new one', () => {
    expect(plan({ link: null })).toEqual({ action: 'issue' })
  })

  test('with only a revoked link gets a new one', () => {
    expect(plan({ link: revoked() })).toEqual({ action: 'issue' })
  })

  test('with a held link: the hold is lifted, same row and token', () => {
    expect(plan({ link: aLink({ revokeHeld: true }) })).toEqual({
      action: 'unhold',
      linkId: 'link-1',
    })
  })

  test('with its live link: nothing to do', () => {
    expect(plan({})).toEqual({ action: 'none' })
  })

  test('with an expired but unrevoked link: no second link (the unique index); planExpiryUpdate moves it', () => {
    const link = aLink({ expiresAt: new Date(now().getTime() - 1) })
    expect(plan({ link })).toEqual({ action: 'none' })
  })

  test('that is already over gets no new link (e.g. a late change to an old booking)', () => {
    const over = aStay({ arrivalOn: '2026-12-01', departureOn: '2026-12-03' })
    expect(plan({ stay: over, link: null })).toEqual({ action: 'none' })
    expect(plan({ stay: over, link: revoked() })).toEqual({ action: 'none' })
  })
})

describe('planLinkForStay: a stay that is not booked', () => {
  test.each(['cancelled', 'pending'] as const)(
    '%s, code not protected: the live link is revoked as cancelled (M2 for pending)',
    (status) => {
      expect(plan({ stay: aStay({ status }) })).toEqual({
        action: 'revoke',
        linkId: 'link-1',
        revokedAt: now(),
        reason: 'cancelled',
      })
    },
  )

  test.each(['cancelled', 'pending'] as const)(
    '%s, code protected: the link is held',
    (status) => {
      expect(plan({ stay: aStay({ status }), codeProtected: true })).toEqual({
        action: 'revoke_held',
        linkId: 'link-1',
      })
    },
  )

  test.each(['cancelled', 'pending'] as const)(
    '%s without a live link: nothing',
    (status) => {
      expect(plan({ stay: aStay({ status }), link: null })).toEqual({
        action: 'none',
      })
      expect(plan({ stay: aStay({ status }), link: revoked() })).toEqual({
        action: 'none',
      })
    },
  )
})

describe('planLinkForStay: refusals', () => {
  test('a link of another stay', () => {
    expect(
      planLinkForStay({ ...base, link: aLink({ stayId: 'other' }) }),
    ).toEqual({ ok: false, error: 'wrong_stay' })
  })

  test('bad grace days', () => {
    expect(planLinkForStay({ ...base, graceDays: -1 })).toEqual({
      ok: false,
      error: 'invalid_grace_days',
    })
  })
})

// --- The review's H2 sequence, driven by the stays apply rules --------------------------------------------------

const CONTEXT: ApplyContext = {
  propertyId: 1,
  rooms: {
    apartments: [{ id: 'apt-a10', code: 'A10', beds24RoomId: 10 }],
    virtualRoomIds: [],
  },
  stayTimes: { checkInTime: '15:00', checkOutTime: '11:00' },
  now: now(),
  guestLinkWrittenAt: null,
}

function snapshot(
  status: BookingSnapshot['status'],
  minutes: number,
  dates: { arrival: string; departure: string } = {
    arrival: '2027-01-08',
    departure: '2027-01-10',
  },
): BookingSnapshot {
  return {
    bookingId: 1,
    masterId: null,
    propertyId: 1,
    roomId: 10,
    status,
    subStatus: null,
    ...dates,
    numAdult: 2,
    numChild: 0,
    leadName: null,
    channel: 'airbnb',
    otaReference: null,
    modifiedAt: new Date(Date.UTC(2027, 0, 1, 0, minutes)),
    guestLinkItem: undefined,
  }
}

function apply(existing: StayFacts | null, snap: BookingSnapshot): StayFacts {
  const decision = decideApply(existing, snap, CONTEXT, null)
  if (decision.kind !== 'create' && decision.kind !== 'update') {
    throw new Error(`expected an apply, got ${decision.kind}`)
  }
  return decision.stay
}

const forLink = (stay: StayFacts): StayForLink => ({
  id: stay.id,
  status: stay.status,
  arrivalOn: stay.arrivalOn,
  departureOn: stay.departureOn,
  checkInAt: stay.checkInAt,
  checkOutAt: stay.checkOutAt,
})

/** What the repo does with each plan, on the in-memory record. */
function carryOut(
  link: GuestLinkRecord,
  step: LinkStatusPlan,
): GuestLinkRecord {
  switch (step.action) {
    case 'revoke_held':
      return { ...link, revokeHeld: true }
    case 'unhold':
      return { ...link, revokeHeld: false }
    case 'revoke':
      return {
        ...link,
        revokedAt: step.revokedAt,
        revokeReason: step.reason,
        revokeHeld: false,
      }
    case 'issue':
    case 'none':
      return link
  }
}

describe('H2: the held link comes back on every path into booked', () => {
  test('confirmed → cancelled (code protected) → request → confirmed unholds the same link', () => {
    const s0 = apply(null, snapshot('confirmed', 0))
    const link0 = aLink({ stayId: s0.id })
    const steps = [
      snapshot('cancelled', 5),
      snapshot('request', 10),
      snapshot('confirmed', 15),
    ]
    const { link, actions } = steps.reduce(
      (acc, snap) => {
        const stay = apply(acc.stay, snap)
        const result = planLinkForStay({
          stay: forLink(stay),
          link: acc.link,
          codeProtected: true,
          graceDays: 1,
          now: now(),
        })
        if (!result.ok) throw new Error(result.error)
        return {
          stay,
          link: carryOut(acc.link, result.value),
          actions: [...acc.actions, result.value.action],
        }
      },
      { stay: s0, link: link0, actions: [] as string[] },
    )
    expect(actions).toEqual(['revoke_held', 'revoke_held', 'unhold'])
    expect(linkState(link, now())).toBe('active')
    expect(link.id).toBe(link0.id)
  })

  test('cancelled (held) → confirmed on new dates in one message: unhold, then the expiry follows (review p4 c)', () => {
    const s0 = apply(null, snapshot('confirmed', 0))
    const s1 = apply(s0, snapshot('cancelled', 5))
    const held = aLink({ stayId: s0.id, revokeHeld: true })
    const s2 = apply(
      s1,
      snapshot('confirmed', 10, {
        arrival: '2027-02-10',
        departure: '2027-02-12',
      }),
    )
    const step = planLinkForStay({
      stay: forLink(s2),
      link: held,
      codeProtected: true,
      graceDays: 1,
      now: now(),
    })
    expect(step).toEqual({
      ok: true,
      value: { action: 'unhold', linkId: held.id },
    })
    const expiry = planExpiryUpdate({
      link: { ...held, revokeHeld: false },
      stay: forLink(s2),
      graceDays: 1,
    })
    expect(expiry).toEqual({
      ok: true,
      value: {
        action: 'set_expiry',
        linkId: held.id,
        expiresAt: new Date('2027-02-13T21:59:59.999Z'),
      },
    })
  })

  test('confirmed → request (code not protected) → confirmed: revoked, then a new link (M2)', () => {
    const s0 = apply(null, snapshot('confirmed', 0))
    const link0 = aLink({ stayId: s0.id })
    const s1 = apply(s0, snapshot('request', 5))
    const first = planLinkForStay({
      stay: forLink(s1),
      link: link0,
      codeProtected: false,
      graceDays: 1,
      now: now(),
    })
    if (!first.ok) throw new Error(first.error)
    expect(first.value.action).toBe('revoke')
    const s2 = apply(s1, snapshot('confirmed', 10))
    expect(
      planLinkForStay({
        stay: forLink(s2),
        link: carryOut(link0, first.value),
        codeProtected: false,
        graceDays: 1,
        now: now(),
      }),
    ).toEqual({ ok: true, value: { action: 'issue' } })
  })
})
