// "Revoke now" and the owner retry against a real Postgres: a held code (and the held link) is revoked and audited,
// the reconciler then deletes it and never plans it again; stale clicks on a code the reconciler took back are
// refused; a retry is refused while the door already has a live code.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createFakeAccessProvider } from '#/integrations/fakes/access-provider'
import {
  DAY_BEFORE,
  DEV_A10,
  SETTINGS,
  auditRows,
  cipher,
  confirmCodes,
  db,
  grantsOf,
  insertLink,
  insertPoint,
  insertStay,
  linkRow,
  markShown,
  minutesAfter,
  onlyGrant,
  reconcileDepsAt,
  resetTables,
  setGrantStatus,
  updateStay,
} from './access-flows.test-support'
import { reconcileAccess } from './reconcile-access'
import { retryDoorCode } from './retry-door-code'
import { revokeDoorCode } from './revoke-door-code'

const NOW = minutesAfter(DAY_BEFORE, 30)
const deps = { db, cipher, now: () => NOW, settings: SETTINGS }
const keypad = () => createFakeAccessProvider({ keypads: { [DEV_A10]: [] } })

/** A booked stay whose shown code is held after a cancellation, with its held link. */
async function heldAfterCancellation() {
  await insertPoint()
  const stay = await insertStay()
  const provider = keypad()
  await confirmCodes(provider)
  const grant = await onlyGrant(stay.id)
  await markShown(grant.id, DAY_BEFORE)
  const linkId = await insertLink(stay.id, { held: true })
  await updateStay(stay.id, { status: 'cancelled' })
  await reconcileAccess(reconcileDepsAt(provider, minutesAfter(DAY_BEFORE, 20)))
  return { stay, grant, linkId, provider }
}

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('revokeDoorCode', () => {
  test('revokes the held code and the held link, audits both; the reconciler deletes it and plans nothing new', async () => {
    const { stay, grant, linkId, provider } = await heldAfterCancellation()
    expect((await onlyGrant(stay.id)).revokeHeld).toBe(true)

    const result = await revokeDoorCode(
      { stayId: stay.id, grantId: grant.id },
      deps,
    )

    expect(result).toEqual({
      ok: true,
      value: { grantId: grant.id, replacementLive: false, linkRevoked: true },
    })
    // The grant records the owner (so it is not planned again); the audit row keeps the hold's reason.
    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'revoking',
      revokeHeld: false,
      revokeReason: 'owner',
    })
    expect((await linkRow(linkId)).revokedAt).not.toBeNull()
    expect(await auditRows()).toEqual([
      {
        action: 'code_revoked',
        details: { grantId: grant.id, reason: 'cancelled' },
      },
      { action: 'link_revoked', details: { linkId, reason: 'cancelled' } },
    ])
    await reconcileAccess(reconcileDepsAt(provider, minutesAfter(NOW, 5)))
    await reconcileAccess(reconcileDepsAt(provider, minutesAfter(NOW, 10)))
    expect(await grantsOf(stay.id)).toHaveLength(1)
    expect((await onlyGrant(stay.id)).status).toBe('revoked')
  })

  test('the booking confirmed again after "Revoke now": no new code is planned behind the owner (decision 118, P4)', async () => {
    const { stay, grant, provider } = await heldAfterCancellation()
    await revokeDoorCode({ stayId: stay.id, grantId: grant.id }, deps)
    await updateStay(stay.id, { status: 'confirmed' })

    await reconcileAccess(reconcileDepsAt(provider, minutesAfter(NOW, 5)))
    await reconcileAccess(reconcileDepsAt(provider, minutesAfter(NOW, 10)))

    expect(await grantsOf(stay.id)).toHaveLength(1)
    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'revoked',
      revokeReason: 'owner',
    })
  })

  test('the booking reinstated with a later check-out after "Revoke now": still nothing planned for that door (C5)', async () => {
    const { stay, grant, provider } = await heldAfterCancellation()
    await revokeDoorCode({ stayId: stay.id, grantId: grant.id }, deps)
    await updateStay(stay.id, {
      status: 'confirmed',
      checkOutAt: new Date('2027-01-12T10:00:00Z'),
    })

    await reconcileAccess(reconcileDepsAt(provider, minutesAfter(NOW, 5)))
    await reconcileAccess(reconcileDepsAt(provider, minutesAfter(NOW, 10)))

    expect(await grantsOf(stay.id)).toHaveLength(1)
    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'revoked',
      revokeReason: 'owner',
    })
  })

  test('a stale click: the reconciler already took the code back (the stay is booked again), so it is refused', async () => {
    const { stay, grant, provider } = await heldAfterCancellation()
    await updateStay(stay.id, { status: 'confirmed' })
    await reconcileAccess(
      reconcileDepsAt(provider, minutesAfter(DAY_BEFORE, 25)),
    )
    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'confirmed',
      revokeHeld: false,
    })

    const result = await revokeDoorCode(
      { stayId: stay.id, grantId: grant.id },
      deps,
    )

    expect(result).toEqual({ ok: false, error: 'not_held' })
    expect((await onlyGrant(stay.id)).status).toBe('confirmed')
    expect(await auditRows()).toEqual([])
  })

  test('a held code beside a live replacement: revoked, the link stays, and the guest keeps a working code', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypad()
    await confirmCodes(provider)
    const old = await onlyGrant(stay.id)
    await markShown(old.id, DAY_BEFORE)
    const linkId = await insertLink(stay.id)
    await updateStay(stay.id, { checkOutAt: new Date('2027-01-12T12:00:00Z') })
    await reconcileAccess(
      reconcileDepsAt(provider, minutesAfter(DAY_BEFORE, 20)),
    )

    const result = await revokeDoorCode(
      { stayId: stay.id, grantId: old.id },
      deps,
    )

    expect(result.ok ? result.value : result.error).toEqual({
      grantId: old.id,
      replacementLive: true,
      linkRevoked: false,
    })
    expect((await linkRow(linkId)).revokedAt).toBeNull()
  })

  test('a second click finds the code no longer held', async () => {
    const { stay, grant } = await heldAfterCancellation()

    await revokeDoorCode({ stayId: stay.id, grantId: grant.id }, deps)
    const again = await revokeDoorCode(
      { stayId: stay.id, grantId: grant.id },
      deps,
    )

    expect(again).toEqual({ ok: false, error: 'not_held' })
  })

  test('an unknown grant is not_found', async () => {
    const stay = await insertStay()

    const result = await revokeDoorCode(
      { stayId: stay.id, grantId: '01a00000-0000-7000-8000-000000000000' },
      deps,
    )

    expect(result).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('retryDoorCode', () => {
  test('a failed grant goes back to planned and the reconciler sends it again', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypad()
    provider.dropNextCreate()
    await reconcileAccess(reconcileDepsAt(provider, DAY_BEFORE))
    const grant = await onlyGrant(stay.id)
    await setGrantStatus(grant.id, 'failed')

    const result = await retryDoorCode(
      { stayId: stay.id, grantId: grant.id },
      deps,
    )
    await reconcileAccess(reconcileDepsAt(provider, minutesAfter(NOW, 1)))

    expect(result).toEqual({ ok: true, value: { grantId: grant.id } })
    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'creating',
      attempts: 1,
    })
    expect(await auditRows()).toEqual([
      { action: 'code_retried', details: { grantId: grant.id } },
    ])
  })

  test('refused while the door already has a live code, and for a grant that has not failed', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())
    const live = await onlyGrant(stay.id)

    const notFailed = await retryDoorCode(
      { stayId: stay.id, grantId: live.id },
      deps,
    )
    // The code failed, then the dates moved: the reconciler plans a code for the new window beside it.
    await setGrantStatus(live.id, 'failed')
    await updateStay(stay.id, { checkOutAt: new Date('2027-01-12T12:00:00Z') })
    await reconcileAccess(
      reconcileDepsAt(keypad(), minutesAfter(DAY_BEFORE, 40)),
    )
    const second = (await grantsOf(stay.id)).find((g) => g.id !== live.id)
    const blocked = await retryDoorCode(
      { stayId: stay.id, grantId: live.id },
      deps,
    )

    expect(await auditRows()).toEqual([])
    expect(notFailed).toEqual({ ok: false, error: 'not_failed' })
    expect(second?.status).toBe('creating')
    expect(blocked).toEqual({ ok: false, error: 'live_grant_exists' })
  })
})
