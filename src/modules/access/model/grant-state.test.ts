import { describe, expect, test } from 'vitest'
import { SETTINGS, STAY_END, STAY_START, at, makeGrant } from './test-fixtures'
import {
  ATTEMPT_FREE_REFUSALS,
  MAX_CREATE_ATTEMPTS,
  applyGrantEvent,
} from './grant-state'
import type { GrantEvent } from './grant-state'
import type { Grant } from './types'

const rules = {
  protectHours: SETTINGS.protectHours,
  deleteAttempts: SETTINGS.deleteAttempts,
}
const NOW = at('2027-01-08T13:05:00Z')
const SHOWN = at('2027-01-08T14:00:00Z')

function apply(grant: Grant, event: GrantEvent) {
  return applyGrantEvent(grant, event, rules)
}

function value(grant: Grant, event: GrantEvent): Grant {
  const result = apply(grant, event)
  if (!result.ok)
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`)
  return result.value
}

describe('creating and confirming', () => {
  test('planned → creating when createKey is sent; counts the attempt and keeps the sent start', () => {
    const sentStart = at('2027-01-10T14:21:00Z')
    const next = value(makeGrant(), {
      type: 'create_sent',
      at: NOW,
      startsAt: sentStart,
    })
    expect(next).toMatchObject({
      status: 'creating',
      attempts: 1,
      lastAttemptAt: NOW,
      startsAt: sentStart,
    })
  })

  test('does not change the input grant', () => {
    const grant = makeGrant()
    value(grant, { type: 'create_sent', at: NOW, startsAt: STAY_START })
    expect(grant.status).toBe('planned')
  })

  test('creating → creating on a resend, up to the attempt cap', () => {
    const grant = makeGrant({ status: 'creating', attempts: 2 })
    expect(
      value(grant, { type: 'create_sent', at: NOW, startsAt: STAY_START })
        .attempts,
    ).toBe(3)
    const capped = makeGrant({
      status: 'creating',
      attempts: MAX_CREATE_ATTEMPTS,
    })
    expect(
      apply(capped, { type: 'create_sent', at: NOW, startsAt: STAY_START }),
    ).toEqual({
      ok: false,
      error: { kind: 'attempts_exhausted' },
    })
  })

  test('creating → confirmed when seen on the keypad', () => {
    const grant = makeGrant({ status: 'creating', attempts: 1 })
    expect(
      value(grant, { type: 'seen', at: NOW, providerKeyId: '17' }),
    ).toMatchObject({
      status: 'confirmed',
      confirmedAt: NOW,
      providerKeyId: '17',
      lastError: null,
    })
  })

  test('a late-appearing code confirms a planned (retried) or failed grant instead of being created twice', () => {
    const planned = makeGrant({ status: 'planned', attempts: 0 })
    expect(
      value(planned, { type: 'seen', at: NOW, providerKeyId: '17' }).status,
    ).toBe('confirmed')
    const failed = makeGrant({ status: 'failed', attempts: 5 })
    expect(
      value(failed, { type: 'seen', at: NOW, providerKeyId: '17' }).status,
    ).toBe('confirmed')
  })

  test('creating → failed after 5 attempts, not before', () => {
    expect(MAX_CREATE_ATTEMPTS).toBe(5)
    const early = makeGrant({ status: 'creating', attempts: 4 })
    expect(apply(early, { type: 'gave_up', at: NOW })).toEqual({
      ok: false,
      error: { kind: 'attempts_left' },
    })
    const done = makeGrant({ status: 'creating', attempts: 5 })
    expect(value(done, { type: 'gave_up', at: NOW }).status).toBe('failed')
  })

  test('a create refused because the hub, keypad or quota is down gives the attempt back (C1)', () => {
    const claimed = makeGrant({
      status: 'creating',
      attempts: 3,
      lastAttemptAt: NOW,
    })
    expect(
      value(claimed, { type: 'create_refused', at: NOW, error: 'hub_offline' }),
    ).toMatchObject({
      status: 'creating',
      attempts: 2,
      lastAttemptAt: NOW,
      lastError: 'hub_offline',
    })
  })

  test('only the down-environment refusals give the attempt back; the others keep counting (C1, L3-05)', () => {
    expect([...ATTEMPT_FREE_REFUSALS].sort()).toEqual([
      'device_offline',
      'hub_offline',
      'network',
      'rate_limited',
      'unauthorized',
    ])
    const claimed = makeGrant({ status: 'creating', attempts: 1 })
    expect(
      apply(claimed, { type: 'create_refused', at: NOW, error: 'unknown' }),
    ).toMatchObject({ ok: false, error: { kind: 'counts_as_attempt' } })
  })

  test('a network failure gives the attempt back but keeps the send time, so the resend wait still holds (L3-05)', () => {
    const claimed = makeGrant({
      status: 'creating',
      attempts: 2,
      lastAttemptAt: NOW,
    })
    expect(
      value(claimed, { type: 'create_refused', at: NOW, error: 'network' }),
    ).toMatchObject({
      status: 'creating',
      attempts: 1,
      lastAttemptAt: NOW,
      lastError: 'network',
    })
  })

  test('create_refused applies only to a creating grant with an attempt to give back', () => {
    const none = makeGrant({ status: 'creating', attempts: 0 })
    expect(
      apply(none, { type: 'create_refused', at: NOW, error: 'hub_offline' }).ok,
    ).toBe(false)
    const revoking = makeGrant({ status: 'revoking', attempts: 1 })
    expect(
      apply(revoking, {
        type: 'create_refused',
        at: NOW,
        error: 'hub_offline',
      }).ok,
    ).toBe(false)
  })

  test('failed → planned on owner retry, with a fresh attempt count (the last send time is kept)', () => {
    const failed = makeGrant({
      status: 'failed',
      attempts: 5,
      lastError: 'timeout',
      lastAttemptAt: NOW,
    })
    expect(value(failed, { type: 'retry', at: NOW })).toMatchObject({
      status: 'planned',
      attempts: 0,
      lastAttemptAt: NOW,
      lastError: null,
    })
  })

  test('confirmed → creating when missing from the keypad before its end (logged by the flow)', () => {
    const grant = makeGrant({
      status: 'confirmed',
      attempts: 3,
      lastAttemptAt: NOW,
    })
    expect(value(grant, { type: 'missing', at: NOW })).toMatchObject({
      status: 'creating',
      attempts: 0,
      lastAttemptAt: null,
    })
  })

  test('a failed call records the error without changing the status', () => {
    const grant = makeGrant({ status: 'creating', attempts: 1 })
    expect(
      value(grant, { type: 'call_failed', at: NOW, error: 'hub_offline' }),
    ).toMatchObject({
      status: 'creating',
      lastError: 'hub_offline',
    })
  })
})

describe('ending and cancelling', () => {
  test('confirmed → expired at the end time, not before', () => {
    const grant = makeGrant({ status: 'confirmed' })
    expect(
      apply(grant, { type: 'ended', at: at('2027-01-12T08:59:59Z') }),
    ).toEqual({
      ok: false,
      error: { kind: 'before_end' },
    })
    expect(value(grant, { type: 'ended', at: STAY_END }).status).toBe('expired')
  })

  test('a held confirmed grant expires too: the end time is the guarantee', () => {
    const grant = makeGrant({ status: 'confirmed', revokeHeld: true })
    expect(value(grant, { type: 'ended', at: STAY_END }).status).toBe('expired')
  })

  test('planned → cancelled when not needed and never sent', () => {
    const grant = makeGrant()
    expect(
      value(grant, { type: 'not_needed', at: NOW, reason: 'cancelled' }),
    ).toMatchObject({
      status: 'cancelled',
      revokeReason: 'cancelled',
    })
  })

  test('after an owner retry the grant still counts as sent: its earlier creates may yet reach the keypad', () => {
    const failed = makeGrant({
      status: 'failed',
      attempts: 5,
      lastAttemptAt: NOW,
      firstShownAt: SHOWN,
    })
    const retried = value(failed, { type: 'retry', at: NOW })
    expect(
      apply(retried, { type: 'not_needed', at: NOW, reason: 'cancelled' }),
    ).toEqual({ ok: false, error: { kind: 'sent_before' } })
    expect(
      value(retried, { type: 'revoke', at: NOW, reason: 'owner' }).status,
    ).toBe('revoking')
    // Shown before it failed, so a retried grant near arrival is protected and can be held.
    const near = at('2027-01-10T10:00:00Z')
    expect(
      value(retried, { type: 'hold', at: near, reason: 'cancelled' }),
    ).toMatchObject({ status: 'planned', revokeHeld: true })
  })

  test('a planned grant that was sent before (owner retry) must be revoked, not cancelled', () => {
    const grant = makeGrant({ status: 'planned', attempts: 2 })
    expect(
      apply(grant, { type: 'not_needed', at: NOW, reason: 'cancelled' }),
    ).toEqual({
      ok: false,
      error: { kind: 'sent_before' },
    })
    expect(
      value(grant, { type: 'revoke', at: NOW, reason: 'cancelled' }).status,
    ).toBe('revoking')
  })
})

describe('revoking', () => {
  test('creating or confirmed → revoking when not needed and not protected', () => {
    for (const status of ['creating', 'confirmed'] as const) {
      const grant = makeGrant({ status, attempts: 1 })
      expect(
        value(grant, { type: 'revoke', at: NOW, reason: 'dates_changed' }),
      ).toMatchObject({
        status: 'revoking',
        revokeReason: 'dates_changed',
        deleteAttempts: 0,
      })
    }
  })

  test('an automatic revoke of a protected code is refused (it must be held)', () => {
    const grant = makeGrant({ status: 'confirmed', firstShownAt: SHOWN })
    expect(
      apply(grant, { type: 'revoke', at: NOW, reason: 'cancelled' }),
    ).toEqual({
      ok: false,
      error: { kind: 'protected' },
    })
  })

  test('"New door code" revokes a protected code anyway (decision 98)', () => {
    const grant = makeGrant({ status: 'confirmed', firstShownAt: SHOWN })
    expect(
      value(grant, { type: 'revoke', at: NOW, reason: 'new_code' }).status,
    ).toBe('revoking')
  })

  test('a never-sent planned grant cannot be revoked; it is cancelled', () => {
    expect(
      apply(makeGrant(), { type: 'revoke', at: NOW, reason: 'cancelled' }),
    ).toEqual({
      ok: false,
      error: { kind: 'never_sent' },
    })
  })

  test('revoking counts deletes up to access.delete_attempts', () => {
    const grant = makeGrant({ status: 'revoking', deleteAttempts: 2 })
    expect(value(grant, { type: 'delete_sent', at: NOW })).toMatchObject({
      deleteAttempts: 3,
      lastAttemptAt: NOW,
    })
    expect(
      apply({ ...grant, deleteAttempts: 3 }, { type: 'delete_sent', at: NOW }),
    ).toEqual({
      ok: false,
      error: { kind: 'attempts_exhausted' },
    })
  })

  test('revoking → revoked when gone from the key list', () => {
    const grant = makeGrant({ status: 'revoking', deleteAttempts: 1 })
    expect(value(grant, { type: 'gone', at: NOW })).toMatchObject({
      status: 'revoked',
      revokedAt: NOW,
    })
  })

  test('revoking → revoke_unverified only after access.delete_attempts deletes', () => {
    const early = makeGrant({ status: 'revoking', deleteAttempts: 2 })
    expect(apply(early, { type: 'delete_unverified', at: NOW })).toEqual({
      ok: false,
      error: { kind: 'attempts_left' },
    })
    const done = makeGrant({ status: 'revoking', deleteAttempts: 3 })
    expect(value(done, { type: 'delete_unverified', at: NOW }).status).toBe(
      'revoke_unverified',
    )
  })

  test('revoke_unverified → revoked once absent; no more deletes', () => {
    const grant = makeGrant({ status: 'revoke_unverified', deleteAttempts: 3 })
    expect(value(grant, { type: 'gone', at: NOW }).status).toBe('revoked')
    expect(apply(grant, { type: 'delete_sent', at: NOW }).ok).toBe(false)
  })
})

describe('holding a protected code', () => {
  const shown = makeGrant({ status: 'confirmed', firstShownAt: SHOWN })

  test('confirmed, protected, not needed → held with an urgent alert (status stays confirmed)', () => {
    expect(
      value(shown, { type: 'hold', at: NOW, reason: 'cancelled' }),
    ).toMatchObject({
      status: 'confirmed',
      revokeHeld: true,
      revokeReason: 'cancelled',
    })
  })

  test('a code that is not protected is revoked, not held', () => {
    expect(
      apply(makeGrant({ status: 'confirmed' }), {
        type: 'hold',
        at: NOW,
        reason: 'cancelled',
      }),
    ).toEqual({
      ok: false,
      error: { kind: 'not_protected' },
    })
  })

  test('a held code is not revoked automatically, only by the owner', () => {
    const held = value(shown, { type: 'hold', at: NOW, reason: 'cancelled' })
    expect(
      apply(held, { type: 'revoke', at: NOW, reason: 'cancelled' }),
    ).toMatchObject({
      ok: false,
      error: {
        kind: 'illegal_transition',
        from: 'confirmed',
        event: 'revoke',
        held: true,
      },
    })
    expect(value(held, { type: 'revoke_now', at: NOW })).toMatchObject({
      status: 'revoking',
      revokeHeld: false,
      revokeReason: 'owner',
    })
  })

  test('"Revoke now" on a held code records the owner, so the code is not planned again (decision 118)', () => {
    const held = value(shown, { type: 'hold', at: NOW, reason: 'no_show' })
    expect(value(held, { type: 'revoke_now', at: NOW }).revokeReason).toBe(
      'owner',
    )
  })

  test('"Revoke now" on a grant that is not held records the owner as the reason', () => {
    expect(value(shown, { type: 'revoke_now', at: NOW }).revokeReason).toBe(
      'owner',
    )
  })

  test('"Revoke now" on a never-sent grant cancels it', () => {
    expect(value(makeGrant(), { type: 'revoke_now', at: NOW })).toMatchObject({
      status: 'cancelled',
      revokeReason: 'owner',
    })
  })

  test('a hold is lifted when the stay wants the same code again (e.g. cancellation undone)', () => {
    const held = value(shown, { type: 'hold', at: NOW, reason: 'cancelled' })
    expect(value(held, { type: 'unhold', at: NOW })).toMatchObject({
      status: 'confirmed',
      revokeHeld: false,
      revokeReason: null,
    })
    expect(apply(shown, { type: 'unhold', at: NOW }).ok).toBe(false)
  })
})

describe('a create that may have landed after the grant was retired (create_landed)', () => {
  const LATER = at('2027-01-08T13:07:00Z')

  test('a revoking grant waits for the late code: lastAttemptAt is stamped', () => {
    const revoking = makeGrant({
      status: 'revoking',
      attempts: 1,
      lastAttemptAt: NOW,
      revokeReason: 'new_code',
    })
    expect(value(revoking, { type: 'create_landed', at: LATER })).toMatchObject(
      { status: 'revoking', lastAttemptAt: LATER, deleteAttempts: 0 },
    )
  })

  test('a cancelled grant goes back to revoking, so the late code is deleted', () => {
    const cancelled = makeGrant({
      status: 'cancelled',
      revokeReason: 'new_code',
    })
    expect(
      value(cancelled, { type: 'create_landed', at: LATER }),
    ).toMatchObject({
      status: 'revoking',
      lastAttemptAt: LATER,
      deleteAttempts: 0,
      revokeReason: 'new_code',
    })
  })

  test('a live grant is not changed by it', () => {
    expect(
      apply(makeGrant({ status: 'creating', attempts: 1 }), {
        type: 'create_landed',
        at: LATER,
      }).ok,
    ).toBe(false)
  })
})

describe('illegal transitions return an error, never throw', () => {
  const cases: ReadonlyArray<[Grant['status'], GrantEvent]> = [
    ['revoked', { type: 'seen', at: NOW, providerKeyId: '1' }],
    ['expired', { type: 'create_sent', at: NOW, startsAt: STAY_START }],
    ['cancelled', { type: 'retry', at: NOW }],
    ['confirmed', { type: 'retry', at: NOW }],
    ['planned', { type: 'gone', at: NOW }],
    ['planned', { type: 'missing', at: NOW }],
    ['revoking', { type: 'hold', at: NOW, reason: 'cancelled' }],
    ['failed', { type: 'ended', at: STAY_END }],
    ['revoke_unverified', { type: 'revoke_now', at: NOW }],
  ]

  test.each(cases)('%s + %o', (status, event) => {
    const result = apply(
      makeGrant({ status, attempts: 5, deleteAttempts: 3 }),
      event,
    )
    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'illegal_transition', from: status, event: event.type },
    })
  })
})
