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
import { auditRows, db, insertStay } from '#/flows/access-flows.test-support'
import { raiseDirect } from '#/flows/alert-flows.test-support'
import {
  WEBHOOK_SECRET,
  putSetting,
  putStayTimes,
  resetJobTables,
  testServices,
} from '#/flows/scheduled/jobs.test-support'
import { BUSY_MESSAGE } from './action-result'
import { newDoorCodeAction } from './stay-access-work'
import { resolveStayAlertAction } from './stay-alert-work'
import {
  ERASE_CONFIRMATION,
  enterGuestAction,
  eraseGuestDataAction,
} from './stay-guest-work'
import { replaceLinkAction, resendLinkAction } from './stay-link-work'
import { markNoShowAction } from './stay-times-work'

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
  }, 15_000)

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
  }, 15_000)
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

describe('resolve a stay alert (final admin review ADM-1)', () => {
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
