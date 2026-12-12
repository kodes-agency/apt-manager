// The stay page's owner actions against a real Postgres: each flow's typed errors come back in plain words (busy
// included), Resend and Replace use the short-budget link writer and never the long-retry booking source, the shadow
// week works without Beds24, erasing needs the typed word, and refused guest fields name the rule, never the value.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createFakeBookingSource } from '#/integrations/fakes/booking-source'
import type { BookingSource } from '#/modules/stays'
import { applyBooking } from '#/flows/apply-booking'
import {
  CUTOVER_ON,
  applyDeps,
  cipher as beds24Cipher,
  db as beds24Db,
  SHORT_LOCK_WAIT_MS,
  holdStayLock,
  newBookingId,
  snapshot,
  stayIdOf,
} from '#/flows/beds24-flows.test-support'
import {
  DAY_BEFORE,
  auditRows,
  confirmCodes,
  db,
  insertLink,
  insertPoint,
  insertStay,
  markShown,
  minutesAfter,
  onlyGrant,
  reconcileDepsAt,
  setGrantStatus,
  updateStay,
} from '#/flows/access-flows.test-support'
import { reconcileAccess } from '#/flows/reconcile-access'
import { createFakeAccessProvider } from '#/integrations/fakes/access-provider'
import { raiseDirect } from '#/flows/alert-flows.test-support'
import {
  WEBHOOK_SECRET,
  putSetting,
  putStayTimes,
  resetJobTables,
  testServices,
} from '#/flows/scheduled/jobs.test-support'
import { FREQUENT_RUN } from '#/flows/scheduled/cadence'
import { BUSY_MESSAGE } from './action-result'
import {
  newDoorCodeAction,
  releaseAccessAction,
  retryCodeAction,
  revokeNowAction,
} from './stay-access-work'
import { resolveStayAlertAction } from './stay-alert-work'
import {
  ERASE_CONFIRMATION,
  enterGuestAction,
  eraseGuestDataAction,
} from './stay-guest-work'
import { replaceLinkAction, resendLinkAction } from './stay-link-work'
import {
  clearTimeOverrideAction,
  markLeftEarlyAction,
  markNoShowAction,
  setTimeOverrideAction,
} from './stay-times-work'

/** After the beds24 support's NOW (2027-01-03), before the stays it books. */
const NOW = new Date('2027-01-03T12:00:00Z')

/** A booking source that fails the test if anything calls it: Resend and Replace must not use it. */
const forbiddenSource: BookingSource = new Proxy({} as BookingSource, {
  get: () => () => {
    throw new Error('the long-retry bookingSource was called')
  },
})

async function bookedStay(): Promise<string> {
  const booking = snapshot({ bookingId: newBookingId() })
  await applyBooking(booking, 'webhook', applyDeps())
  return stayIdOf(booking.bookingId)
}

beforeEach(async () => {
  await resetJobTables()
  await putStayTimes()
})
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
  await beds24Db.$client.end()
})

describe('stay marks', () => {
  test('a stay whose lock is held answers busy in plain words', async () => {
    const stayId = (await insertStay()).id
    const lock = await holdStayLock(stayId)
    try {
      const result = await markNoShowAction(
        testServices(NOW, { lockWaitMs: SHORT_LOCK_WAIT_MS }).services,
        stayId,
      )
      expect(result).toEqual({ ok: false, message: BUSY_MESSAGE })
    } finally {
      await lock.release()
    }
  })

  test('an unknown stay is refused in plain words', async () => {
    const result = await markNoShowAction(
      testServices(NOW).services,
      '019b0000-0000-7000-8000-00000000dead',
    )
    expect(result.ok).toBe(false)
    expect(result.message).toContain('no longer exists')
  })
})

describe('resend and replace', () => {
  test('use the link writer, never the booking source, after the cut-over', async () => {
    await putSetting('links.cutover_on', CUTOVER_ON)
    const stayId = await bookedStay()
    const writer = createFakeBookingSource({ webhookSecret: WEBHOOK_SECRET })
    const { services } = testServices(NOW, {
      cipher: beds24Cipher,
      bookingSource: () => forbiddenSource,
      linkWriter: () => writer,
    })

    const replaced = await replaceLinkAction(services, stayId)

    expect(replaced.ok).toBe(true)
    expect(replaced.ok && replaced.link?.url).toMatch(
      /^https:\/\/stay\.example\.test\/s\//,
    )
    expect(replaced.ok && replaced.link?.messages.bg).toContain('линк')
    expect(writer.calls().map((c) => c.method)).toContain('writeGuestLink')
  })

  test('in the shadow week they work without Beds24 and show the app’s link', async () => {
    const stayId = await bookedStay()
    const { services } = testServices(NOW, {
      cipher: beds24Cipher,
      bookingSource: null,
      linkWriter: null,
    })

    const replaced = await replaceLinkAction(services, stayId)
    const resent = await resendLinkAction(services, stayId)

    expect(replaced.ok).toBe(true)
    expect(resent.ok).toBe(true)
    expect(resent.ok && resent.link?.url).toBe(
      replaced.ok && replaced.link?.url,
    )
    expect(resent.message).toContain('before the cut-over')
  })

  test('after the cut-over without Beds24 they are refused as not connected', async () => {
    await putSetting('links.cutover_on', CUTOVER_ON)
    const stayId = await bookedStay()
    const { services } = testServices(NOW, {
      bookingSource: null,
      linkWriter: null,
    })
    const result = await resendLinkAction(services, stayId)
    expect(result).toEqual({
      ok: false,
      message:
        'Beds24 is not connected, so the link cannot be read or written.',
    })
  })

  test('after the cut-over they are refused where Beds24 writes are off, and the writer is not called', async () => {
    await putSetting('links.cutover_on', CUTOVER_ON)
    const stayId = await bookedStay()
    const writer = createFakeBookingSource({ webhookSecret: WEBHOOK_SECRET })
    const { services } = testServices(NOW, {
      cipher: beds24Cipher,
      linkWriter: () => writer,
      beds24WritesEnabled: false,
    })

    const replaced = await replaceLinkAction(services, stayId)
    const resent = await resendLinkAction(services, stayId)

    for (const result of [replaced, resent]) {
      expect(result).toEqual({
        ok: false,
        message:
          'Beds24 writes are switched off in this environment (they run in production only), so the link cannot be written.',
      })
    }
    expect(writer.calls().map((c) => c.method)).not.toContain('writeGuestLink')
  })

  test('a held lock answers busy', async () => {
    const stayId = await bookedStay()
    const lock = await holdStayLock(stayId)
    try {
      const result = await resendLinkAction(
        testServices(NOW, { linkWriter: null, lockWaitMs: SHORT_LOCK_WAIT_MS })
          .services,
        stayId,
      )
      expect(result).toEqual({ ok: false, message: BUSY_MESSAGE })
    } finally {
      await lock.release()
    }
  })
})

describe('revoke now', () => {
  /** A booked stay whose shown code is held after a cancellation (the reconciler keeps it until the owner decides). */
  async function heldCode() {
    const provider = createFakeAccessProvider({ keypads: { 'dev-a10': [] } })
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(provider)
    const grant = await onlyGrant(stay.id)
    await markShown(grant.id, DAY_BEFORE)
    await insertLink(stay.id, { held: true })
    await updateStay(stay.id, { status: 'cancelled' })
    await reconcileAccess(
      reconcileDepsAt(provider, minutesAfter(DAY_BEFORE, 20)),
    )
    return { stayId: stay.id, grantId: grant.id }
  }
  const at = minutesAfter(DAY_BEFORE, 30)

  test('says the next frequent run removes the code', async () => {
    const { stayId, grantId } = await heldCode()
    const result = await revokeNowAction(
      testServices(at).services,
      stayId,
      grantId,
    )
    expect(result.ok).toBe(true)
    expect(result.message).toMatch(
      new RegExp(`removed from the keypad on the next ${FREQUENT_RUN}`),
    )
  })

  test('with door codes paused, says the code keeps working until they are switched back on', async () => {
    const { stayId, grantId } = await heldCode()
    const result = await revokeNowAction(
      testServices(at, { doorCodesEnabled: false }).services,
      stayId,
      grantId,
    )
    expect(result.ok).toBe(true)
    expect(result.message).toMatch(/Door codes are paused/)
    expect(result.message).toMatch(/until door codes are switched back on/)
    expect(result.message).not.toMatch(new RegExp(`next ${FREQUENT_RUN}`))
    expect(result.message).not.toMatch(/no working code/)
  })
})

describe('with door codes paused, no answer promises a keypad change on the next run', () => {
  const at = minutesAfter(DAY_BEFORE, 30)
  const paused = () => testServices(at, { doorCodesEnabled: false }).services
  const NEXT_RUN = new RegExp(`next ${FREQUENT_RUN}`)

  /** A paused answer names the pause and says the keypad catches up on the first run after it ends. */
  function expectPausedWording(message: string): void {
    expect(message).toMatch(
      /Door codes are paused \(DOOR_CODES=off in Railway\)/,
    )
    expect(message).toMatch(new RegExp(`first ${FREQUENT_RUN} after that`))
  }

  test('release', async () => {
    await insertPoint()
    const stay = await insertStay()
    const result = await releaseAccessAction(paused(), stay.id, null)
    expect(result.ok).toBe(true)
    expectPausedWording(result.message)
    expect(result.message).not.toMatch(NEXT_RUN)
  })

  // A new code would hide the guest's working one behind "preparing" until the pause ends, so both are refused.
  test('new code is refused, and the working code stays as it is', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(createFakeAccessProvider({ keypads: { 'dev-a10': [] } }))
    const before = await onlyGrant(stay.id)
    const result = await newDoorCodeAction(paused(), stay.id)
    expect(result).toEqual({
      ok: false,
      message:
        'Door codes are paused (DOOR_CODES=off in Railway). Resume them first.',
    })
    expect(await onlyGrant(stay.id)).toEqual(before)
  })

  test('retry is refused, and the failed code stays failed', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = createFakeAccessProvider({ keypads: { 'dev-a10': [] } })
    provider.dropNextCreate()
    await reconcileAccess(reconcileDepsAt(provider, DAY_BEFORE))
    const grant = await onlyGrant(stay.id)
    await setGrantStatus(grant.id, 'failed')
    const result = await retryCodeAction(paused(), stay.id, grant.id)
    expect(result).toEqual({
      ok: false,
      message:
        'Door codes are paused (DOOR_CODES=off in Railway). Resume them first.',
    })
    expect((await onlyGrant(stay.id)).status).toBe('failed')
  })

  test("new code and retry are refused under the owner's pause setting too", async () => {
    await putSetting('automation.door_codes_paused', true)
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(createFakeAccessProvider({ keypads: { 'dev-a10': [] } }))
    const grant = await onlyGrant(stay.id)
    const results = [
      await newDoorCodeAction(testServices(at).services, stay.id),
      await retryCodeAction(testServices(at).services, stay.id, grant.id),
    ]
    for (const result of results) {
      expect(result).toEqual({
        ok: false,
        message:
          'Door codes are paused ("Pause door codes" in Settings). Resume them first.',
      })
    }
  })

  test('did not arrive and left early: ЕСТИ rows still follow, door codes wait', async () => {
    const noShow = await insertStay()
    const leftEarly = await insertStay()
    const results = [
      await markNoShowAction(paused(), noShow.id),
      await markLeftEarlyAction(paused(), leftEarly.id, '2027-01-11'),
    ]
    for (const result of results) {
      expect(result.ok).toBe(true)
      expectPausedWording(result.message)
      expect(result.message).toContain(
        `ЕСТИ rows follow on the next ${FREQUENT_RUN}`,
      )
      expect(result.message).not.toMatch(/Door codes and ЕСТИ rows follow/)
    }
  })

  test('saved and cleared times', async () => {
    const stay = await insertStay()
    const saved = await setTimeOverrideAction(paused(), stay.id, {
      checkInDay: '2027-01-10',
      checkInTime: '18:00',
      checkOutDay: null,
      checkOutTime: null,
    })
    const cleared = await clearTimeOverrideAction(paused(), stay.id)
    expect(saved.ok).toBe(true)
    expectPausedWording(saved.message)
    expect(saved.message).not.toMatch(NEXT_RUN)
    expect(cleared.ok).toBe(true)
    expectPausedWording(cleared.message)
    expect(saved.message).toContain('send the new code')
    expect(cleared.message).toContain('send the new code')
    expect(cleared.message).not.toMatch(/Door codes and ЕСТИ rows follow/)
  })

  test('with door codes on, the same marks still promise the next run', async () => {
    const stay = await insertStay()
    const result = await markNoShowAction(testServices(at).services, stay.id)
    expect(result.message).toContain(
      `Door codes and ЕСТИ rows follow on the next ${FREQUENT_RUN}`,
    )
  })

  test("the owner's pause setting is worded the same way, naming the setting instead of the variable", async () => {
    await putSetting('automation.door_codes_paused', true)
    await insertPoint()
    const stay = await insertStay()
    const released = await releaseAccessAction(
      testServices(at).services,
      stay.id,
      null,
    )
    const marked = await markNoShowAction(
      testServices(at).services,
      (await insertStay()).id,
    )
    for (const result of [released, marked]) {
      expect(result.ok).toBe(true)
      expect(result.message).toMatch(
        /Door codes are paused \("Pause door codes" in Settings\)/,
      )
      expect(result.message).not.toMatch(/DOOR_CODES/)
      expect(result.message).toMatch(
        new RegExp(`first ${FREQUENT_RUN} after that`),
      )
    }
  })
})

test('a time override on another day than the booked one is refused in plain words', async () => {
  const stay = await insertStay()
  const result = await setTimeOverrideAction(
    testServices(NOW).services,
    stay.id,
    {
      checkInDay: '2027-01-09',
      checkInTime: '12:00',
      checkOutDay: null,
      checkOutTime: null,
    },
  )
  expect(result).toEqual({
    ok: false,
    message:
      'Keep the booked days: check-in on the arrival day and check-out on the departure day. Only the time can move.',
  })
})

test('new door code without SwitchBot is refused in plain words', async () => {
  const stayId = (await insertStay()).id
  const result = await newDoorCodeAction(
    testServices(NOW, { access: null }).services,
    stayId,
  )
  expect(result.ok).toBe(false)
  expect(result.message).toContain('SwitchBot is not connected')
})

describe('erase guest data now', () => {
  test('needs the typed word, then erases and audits once', async () => {
    const stayId = (await insertStay()).id
    const { services } = testServices(NOW)

    const wrong = await eraseGuestDataAction(services, stayId, 'erase it')
    expect(wrong).toEqual({
      ok: false,
      message: `Type ${ERASE_CONFIRMATION} to confirm.`,
    })
    expect(await auditRows()).toEqual([])

    const right = await eraseGuestDataAction(
      services,
      stayId,
      ERASE_CONFIRMATION,
    )
    expect(right.ok).toBe(true)
    expect((await auditRows()).map((r) => r.action)).toEqual([
      'guest_data_erased',
    ])
  })
})

describe('enter a guest', () => {
  test('refused fields come back named with their rule, without the value typed', async () => {
    const stayId = (await insertStay()).id
    const typed = 'NOT-A-VALID-NUMBER-%%'
    const result = await enterGuestAction(
      testServices(NOW).services,
      stayId,
      true,
      {
        identity: {
          firstName: 'Testa',
          lastName: 'Fakeova',
          citizenship: 'DE',
          documentNumber: typed,
        },
        arrivalOn: null,
        departureOn: null,
      },
    )
    expect(result.ok).toBe(false)
    const errors = (!result.ok && result.fieldErrors) || []
    expect(errors.length).toBeGreaterThan(0)
    expect(errors.map((e) => e.message).join(' ')).toContain('Document number')
    expect(JSON.stringify(result)).not.toContain(typed)
  })

  test('a valid lead guest is saved by the owner', async () => {
    const stayId = (await insertStay()).id
    const result = await enterGuestAction(
      testServices(NOW).services,
      stayId,
      true,
      {
        identity: {
          firstName: 'Testa',
          lastName: 'Fakeova',
          birthDate: '1990-02-03',
          sex: 'F',
          citizenship: 'DE',
          documentType: 'PAS',
          documentNumber: 'X1234567',
          documentCountry: 'DE',
          documentIssuedOn: '2020-01-01',
        },
        arrivalOn: null,
        departureOn: null,
      },
    )
    expect(result).toMatchObject({ ok: true })
    expect((await auditRows()).map((r) => r.action)).toContain('guest_entered')
  })
})

describe('resolve a stay alert', () => {
  test('resolves an event alert in plain words; refuses one a check owns', async () => {
    const stayId = await bookedStay()
    const ref = {
      id: stayId,
      beds24BookingId: 1,
      apartmentCode: 'A10',
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-12',
    }
    const event = await raiseDirect(
      { kind: 'code_not_working', stay: ref },
      NOW,
    )
    const owned = await raiseDirect({ kind: 'code_failed', stay: ref }, NOW)
    const { services } = testServices(NOW)

    expect(await resolveStayAlertAction(services, event.id)).toEqual({
      ok: true,
      message: 'Resolved.',
    })
    expect(await resolveStayAlertAction(services, owned.id)).toEqual({
      ok: false,
      message:
        'This alert clears by itself once the cause is fixed; it cannot be resolved by hand.',
    })
    expect(await resolveStayAlertAction(services, event.id)).toMatchObject({
      ok: false,
    })
    expect((await auditRows()).map((r) => r.action)).toContain('alert_resolved')
  })
})
