// The check-in page's work functions against a real Postgres: what the form view carries (rules, countries, house
// rules), that a guest id of another stay is refused, and that a submitted check-in shows names only.
import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import {
  BG_LEAD,
  DE_ADULT,
  NOW,
  SHORT_LOCK_WAIT_MS,
  UNKNOWN_ID,
  cipher,
  db,
  holdCheckInLock,
  insertStay,
  personalValuesIn,
} from '#/flows/check-in-flows.test-support'
import {
  fakeOwnerPush,
  pushSubscription,
} from '#/integrations/fakes/owner-push'
import { preparePush, changePushDevice } from '#/flows/owner-push'
import { runEvery5Minutes } from '#/flows/scheduled/every-5-minutes'
import { raiseDirect } from '#/flows/alert-flows.test-support'
import { insertPoint } from '#/flows/access-flows.test-support'
import {
  KEYPAD_A10,
  PING_URL,
  lastSuccess,
  putSetting,
  putStayTimes,
  resetJobTables,
  testServices,
} from '#/flows/scheduled/jobs.test-support'
import { reconcileAfterCheckIn } from '#/flows/scheduled/run-now'
import type { StartLater } from '#/flows/scheduled/run-now'
import {
  acceptRules,
  confirmGuestCard,
  confirmPrivacy,
  loadCheckInForm,
  loadGuestDraft,
  saveGuestCard,
  submitForm,
} from './check-in-work'
import type { CheckInFormView } from './check-in-work'
import { PRIVACY_NOTICE_VERSION } from '#/modules/check-in'

// The stays are written with the check-in test support's cipher, so the services use it too.
const { services, provider } = testServices(NOW, { cipher })
const RULES = { version: 2, text: { en: 'Be kind.', bg: 'Бъдете любезни.' } }

// The work a submit starts after its answer (the door-code reconcile), collected so each test can await it.
let started: Array<Promise<unknown>> = []
const later: StartLater = (work) => {
  started = [...started, work()]
}
/** Awaits the started work and whatever it started in turn (the follow-up reconcile). */
async function backgroundDone(): Promise<void> {
  while (started.length > 0) {
    const pending = started
    started = []
    await Promise.all(pending)
  }
}

beforeEach(async () => {
  await resetJobTables()
  await putSetting('checkin.house_rules', RULES)
})
afterEach(backgroundDone)
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

async function formOf(stayId: string): Promise<CheckInFormView> {
  const outcome = await loadCheckInForm(services, stayId, 'en')
  if (outcome.kind !== 'ok') throw new Error('expected a form')
  return outcome.form
}

async function leadOf(stayId: string): Promise<string> {
  const saved = await saveGuestCard(services, stayId, {
    isLead: true,
    entryMethod: 'typed',
    identity: BG_LEAD,
  })
  if (saved.kind !== 'ok') throw new Error('expected a saved guest')
  return saved.guest.id
}

describe('loadCheckInForm', () => {
  test('carries the stay, the field rules per group, the countries and the house rules', async () => {
    const stayId = await insertStay({ numAdult: 2, numChild: 1 })

    const form = await formOf(stayId)

    expect(form.stay).toEqual({
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-12',
      numAdult: 2,
      numChild: 1,
    })
    expect(form.today).toBe('2027-01-09')
    // Rules saved before the signs existed carry none.
    expect(form.houseRules).toEqual({ ...RULES, highlights: [] })
    expect(form.rules.bg.fields.egn).toBe('required')
    expect(form.rules.eea_ch.fields.egn).toBe('not_asked')
    expect(form.countries).toContainEqual({ code: 'BG', group: 'bg' })
    expect(form.countries).toContainEqual({ code: 'XK', group: 'other' })
    expect(form.checkIn.counts).toMatchObject({ booked: 3, missing: 3 })
  })

  test('offers the document scanner unless the owner switched it off', async () => {
    expect((await formOf(await insertStay())).scanEnabled).toBe(true)
    await putSetting('checkin.scan_enabled', false)
    expect((await formOf(await insertStay())).scanEnabled).toBe(false)
    await putSetting('checkin.scan_enabled', true)
  })

  test('carries the retention settings for the privacy notice: the defaults, then what the owner stored', async () => {
    expect((await formOf(await insertStay())).retention).toEqual({
      idDays: 732,
      problemDays: 90,
    })
    await putSetting('retention.id_days', 730)
    await putSetting('retention.problem_days', 30)
    expect((await formOf(await insertStay())).retention).toEqual({
      idDays: 730,
      problemDays: 30,
    })
  })

  test('the privacy confirmation stores the notice version once, with its time', async () => {
    const stayId = await insertStay()
    await formOf(stayId)
    const stored = async () =>
      (
        await db.execute<{ version: number | null; confirmed: boolean }>(sql`
          select privacy_notice_version as version, privacy_confirmed_at is not null as confirmed
          from check_in where stay_id = ${stayId}`)
      ).rows[0]

    expect(await stored()).toEqual({ version: null, confirmed: false })
    expect(await confirmPrivacy(services, stayId)).toEqual({ kind: 'ok' })
    expect(await stored()).toEqual({
      version: PRIVACY_NOTICE_VERSION,
      confirmed: true,
    })
    expect(await confirmPrivacy(services, stayId)).toEqual({ kind: 'ok' })
    expect(await stored()).toEqual({
      version: PRIVACY_NOTICE_VERSION,
      confirmed: true,
    })
  })

  test('carries the rules the owner picked out as signs, in their order', async () => {
    const highlights = [
      {
        sign: 'smoking',
        kind: 'forbidden',
        title: { en: 'No smoking inside', bg: 'Не се пуши вътре' },
        detail: { en: 'The balcony is fine.', bg: '' },
      },
      {
        sign: 'quiet',
        kind: 'asked',
        title: { en: 'Quiet after 22:00', bg: 'Тишина след 22:00' },
        detail: { en: '', bg: '' },
      },
    ]
    await putSetting('checkin.house_rules', { ...RULES, highlights })

    const form = await formOf(await insertStay())

    expect(form.houseRules).toEqual({ ...RULES, highlights })
    await putSetting('checkin.house_rules', RULES)
  })

  test('has no house rules while the owner has written none', async () => {
    await resetJobTables()
    const form = await formOf(await insertStay())
    expect(form.houseRules).toBeNull()
  })

  test.each(['cancelled', 'pending'] as const)(
    'is unavailable for a %s stay',
    async (status) => {
      const stayId = await insertStay({ status })
      expect(await loadCheckInForm(services, stayId, 'en')).toEqual({
        kind: 'unavailable',
      })
    },
  )

  test('a stay the owner marked "did not arrive" takes no check-in reads or writes', async () => {
    const stayId = await insertStay({ noShowAt: NOW })
    expect(await loadCheckInForm(services, stayId, 'en')).toEqual({
      kind: 'unavailable',
    })
    expect(
      await saveGuestCard(services, stayId, {
        isLead: true,
        entryMethod: 'typed',
        identity: BG_LEAD,
      }),
    ).toEqual({ kind: 'unavailable' })
    expect(await submitForm(services, stayId, later)).toEqual({
      kind: 'unavailable',
    })
  })

  test('is unavailable for an unknown stay', async () => {
    expect(await loadCheckInForm(services, UNKNOWN_ID, 'bg')).toEqual({
      kind: 'unavailable',
    })
  })
})

describe('guests', () => {
  test('a guest id of another stay is refused for saving and for confirming', async () => {
    const mine = await insertStay()
    const other = await insertStay()
    const othersGuest = await leadOf(other)

    const saved = await saveGuestCard(services, mine, {
      guestId: othersGuest,
      entryMethod: 'typed',
      identity: DE_ADULT,
    })
    const confirmed = await confirmGuestCard(services, mine, {
      guestId: othersGuest,
      identity: BG_LEAD,
    })

    expect(saved).toEqual({ kind: 'refused', reason: 'guest_not_found' })
    expect(confirmed).toEqual({ kind: 'refused', reason: 'guest_not_found' })
  })

  test('a second lead is refused', async () => {
    const stayId = await insertStay()
    await leadOf(stayId)
    const again = await saveGuestCard(services, stayId, {
      isLead: true,
      entryMethod: 'typed',
      identity: DE_ADULT,
    })
    expect(again).toEqual({ kind: 'refused', reason: 'lead_exists' })
  })

  test('a structurally invalid card is refused with codes and no value', async () => {
    const stayId = await insertStay()
    const result = await saveGuestCard(services, stayId, {
      isLead: true,
      entryMethod: 'typed',
      identity: { ...BG_LEAD, egn: 'not-digits' },
    })
    expect(result).toEqual({
      kind: 'invalid',
      issues: [{ field: 'egn', code: 'egn_invalid' }],
    })
    expect(personalValuesIn(JSON.stringify(result))).toEqual([])
  })

  test('a draft comes back with hints, and confirming a card with errors changes nothing', async () => {
    const stayId = await insertStay()
    const saved = await saveGuestCard(services, stayId, {
      isLead: true,
      entryMethod: 'typed',
      identity: { citizenship: 'DE', firstName: 'Zoë' },
    })
    if (saved.kind !== 'ok') throw new Error('expected ok')
    expect(saved.errors).toContainEqual({ field: 'lastName', code: 'required' })

    const confirmed = await confirmGuestCard(services, stayId, {
      guestId: saved.guest.id,
      identity: { citizenship: 'DE', firstName: 'Zoë' },
    })
    expect(confirmed.kind).toBe('invalid')
    const form = await formOf(stayId)
    expect(form.checkIn.guests.map((g) => g.status)).toEqual(['draft'])
  })
})

describe('a busy stay', () => {
  test('saving, confirming, accepting and submitting answer busy, so the page can say "try again"', async () => {
    const stayId = await insertStay()
    const leadId = await leadOf(stayId)
    const busyServices = { ...services, lockWaitMs: SHORT_LOCK_WAIT_MS }
    const lock = await holdCheckInLock(stayId)
    try {
      expect(
        await saveGuestCard(busyServices, stayId, {
          guestId: leadId,
          entryMethod: 'typed',
          identity: BG_LEAD,
        }),
      ).toEqual({ kind: 'busy' })
      expect(
        await confirmGuestCard(busyServices, stayId, {
          guestId: leadId,
          identity: BG_LEAD,
        }),
      ).toEqual({ kind: 'busy' })
      expect(await acceptRules(busyServices, stayId, RULES.version)).toEqual({
        kind: 'busy',
      })
      expect(await submitForm(busyServices, stayId, later)).toEqual({
        kind: 'busy',
      })
    } finally {
      await lock.release()
    }
  })
})

describe('loadGuestDraft', () => {
  test('gives the draft back as text values, and only a draft of this stay', async () => {
    const mine = await insertStay()
    const other = await insertStay()
    const draft = await saveGuestCard(services, mine, {
      isLead: true,
      entryMethod: 'typed',
      identity: { citizenship: 'DE', firstName: 'Zoë' },
    })
    const othersDraft = await saveGuestCard(services, other, {
      isLead: true,
      entryMethod: 'typed',
      identity: { citizenship: 'DE', firstName: 'Zoë' },
    })
    if (draft.kind !== 'ok' || othersDraft.kind !== 'ok')
      throw new Error('expected drafts')

    expect(await loadGuestDraft(services, mine, draft.guest.id)).toEqual({
      kind: 'ok',
      values: { citizenship: 'DE', firstName: 'Zoë' },
      arrivalOn: null,
      departureOn: null,
    })
    expect(await loadGuestDraft(services, mine, othersDraft.guest.id)).toEqual({
      kind: 'refused',
      reason: 'guest_not_found',
    })
  })

  test('never gives a confirmed guest back', async () => {
    const stayId = await insertStay()
    const guestId = await leadOf(stayId)
    await confirmGuestCard(services, stayId, { guestId, identity: BG_LEAD })
    expect(await loadGuestDraft(services, stayId, guestId)).toEqual({
      kind: 'refused',
      reason: 'guest_confirmed',
    })
  })
})

describe('the whole path', () => {
  test('submit is blocked until the lead is confirmed and the rules accepted, then completes', async () => {
    const stayId = await insertStay()
    const guestId = await leadOf(stayId)

    const early = await submitForm(services, stayId, later)
    expect(early).toEqual({
      kind: 'refused',
      reason: 'blocked',
      blockers: ['lead_guest_not_confirmed', 'house_rules_not_accepted'],
    })

    const stale = await acceptRules(services, stayId, 1)
    expect(stale).toEqual({ kind: 'refused', reason: 'house_rules_changed' })
    expect(await acceptRules(services, stayId, 2)).toEqual({ kind: 'ok' })
    expect(await confirmPrivacy(services, stayId)).toEqual({ kind: 'ok' })
    const confirmed = await confirmGuestCard(services, stayId, {
      guestId,
      identity: BG_LEAD,
    })
    expect(confirmed.kind).toBe('ok')

    expect(await submitForm(services, stayId, later)).toEqual({
      kind: 'ok',
      newlyCompleted: true,
    })
    expect(await submitForm(services, stayId, later)).toEqual({
      kind: 'ok',
      newlyCompleted: false,
    })
  })

  test('a guest submit notifies once and the scheduled job retries both kinds of push independently of email and Telegram', async () => {
    await putStayTimes()
    await insertPoint({ deviceId: KEYPAD_A10 })
    const owner = 'push-guest-owner'
    await db.execute(
      sql`insert into auth_user(id,name,email) values (${owner},'Test','push@example.test')`,
    )
    try {
      const ownerPush = fakeOwnerPush()
      const t = testServices(NOW, { cipher, ownerPush })
      const earlier = {
        ...t.services,
        now: () => new Date(NOW.getTime() - 1000),
      }
      const ready = await preparePush(owner, null, earlier)
      if (!ready.ok) throw Error('missing test owner setup')
      const pair = await changePushDevice(
        owner,
        {
          intent: 'pair',
          platform: 'iPhone',
          preference: 'all',
          applicationKey: ready.publicKey,
          subscription: pushSubscription(
            'https://web.push.apple.com/synthetic',
          ),
        },
        earlier,
      )
      expect(pair.ok).toBe(true)
      const stayId = await insertStay({
        arrivalOn: '2027-01-20',
        departureOn: '2027-01-22',
      })
      const guestId = await leadOf(stayId)
      await acceptRules(t.services, stayId, 2)
      await confirmGuestCard(t.services, stayId, { guestId, identity: BG_LEAD })
      ownerPush.next.push('retry')
      expect(await submitForm(t.services, stayId, later)).toEqual({
        kind: 'ok',
        newlyCompleted: true,
      })
      await backgroundDone()
      expect(ownerPush.calls.map((c) => c.message.kind)).toEqual(['completed'])
      expect(await submitForm(t.services, stayId, later)).toEqual({
        kind: 'ok',
        newlyCompleted: false,
      })
      await backgroundDone()
      expect(ownerPush.calls).toHaveLength(1)
      await raiseDirect({ kind: 'sync_failing', source: 'pull' }, NOW)
      ownerPush.next.push('retry', 'retry')
      expect((await runEvery5Minutes(t.services, later)).status).toBe('done')
      await backgroundDone()
      expect(
        ownerPush.calls
          .slice(1)
          .map((c) => c.message.kind)
          .sort(),
      ).toEqual(['alerts', 'completed'])
      expect(t.telegram.sent).toHaveLength(1)
      expect(t.email.sent).toHaveLength(1)
      expect(await lastSuccess('every-5-minutes')).toBe(NOW.toISOString())
      expect(t.ping.urls()).toEqual([PING_URL])
      const again = {
        ...t.services,
        now: () => new Date(NOW.getTime() + 300_000),
      }
      // Keep the push provider occupied while a separate check-in needs the
      // five-minute lease. No retries or clock advances may be necessary.
      const duringPush: string[] = []
      const outcome = await runEvery5Minutes(
        {
          ...again,
          ownerPush: {
            ...ownerPush,
            send: async (request) => {
              if (request.message.kind === 'completed') {
                duringPush.push(
                  await reconcileAfterCheckIn(again, stayId, later),
                )
              }
              return ownerPush.send(request)
            },
          },
        },
        later,
      )
      await backgroundDone()
      expect(duringPush).toEqual(['done'])
      expect(outcome.status).toBe('done')
      expect(
        ownerPush.calls
          .slice(3)
          .map((c) => c.message.kind)
          .sort(),
      ).toEqual(['alerts', 'completed'])
      expect(
        (
          await runEvery5Minutes(
            {
              ...again,
              now: () => new Date(NOW.getTime() + 600_000),
            },
            later,
          )
        ).status,
      ).toBe('done')
      await backgroundDone()
      expect(ownerPush.calls).toHaveLength(5)
      expect(t.telegram.sent).toHaveLength(1)
      expect(t.email.sent).toHaveLength(1)
    } finally {
      await backgroundDone()
      await db.execute(sql`delete from auth_user where id=${owner}`)
    }
  })
  test('the submit that completes check-in starts the door code at once, without the 5-minute job', async () => {
    await putStayTimes()
    await insertPoint({ deviceId: KEYPAD_A10 })
    // Eleven days ahead: outside the 48 h lead, so only the completed check-in makes the code due.
    const stayId = await insertStay({
      arrivalOn: '2027-01-20',
      departureOn: '2027-01-22',
    })
    const guestId = await leadOf(stayId)
    await acceptRules(services, stayId, 2)
    await confirmGuestCard(services, stayId, { guestId, identity: BG_LEAD })
    const callsBefore = provider.calls.length

    expect(await submitForm(services, stayId, later)).toEqual({
      kind: 'ok',
      newlyCompleted: true,
    })
    expect(started).toHaveLength(1)
    await backgroundDone()

    const grants = await db.execute<{ status: string }>(
      sql`select status from access_grant where stay_id = ${stayId}`,
    )
    // The follow-up run read the key list and confirmed the code.
    expect(grants.rows.map((row) => row.status)).toEqual(['confirmed'])
    expect(
      provider.calls.slice(callsBefore).map((call) => call.method),
    ).toContain('createCode')

    // A second submit completes nothing new and starts nothing.
    await submitForm(services, stayId, later)
    expect(started).toHaveLength(0)
  })

  test('after submitting, the form view shows names and statuses only, never ID data', async () => {
    const stayId = await insertStay()
    const guestId = await leadOf(stayId)
    await acceptRules(services, stayId, 2)
    await confirmGuestCard(services, stayId, { guestId, identity: BG_LEAD })
    await submitForm(services, stayId, later)

    const form = await formOf(stayId)

    expect(form.checkIn.status).toBe('completed')
    expect(form.checkIn.guests).toHaveLength(1)
    expect(form.checkIn.guests[0]?.names).toEqual({
      firstName: 'Иван',
      middleName: 'Петров',
      lastName: 'Иванов',
    })
    const text = JSON.stringify(form)
    for (const secret of [
      '1985-03-07',
      '8503070004',
      'AA1234567',
      '2020-05-01',
    ])
      expect(text).not.toContain(secret)
  })

  test('a late guest with their own arrival day is added after completion', async () => {
    const stayId = await insertStay({ numAdult: 2 })
    const lead = await leadOf(stayId)
    await acceptRules(services, stayId, 2)
    await confirmGuestCard(services, stayId, {
      guestId: lead,
      identity: BG_LEAD,
    })
    await submitForm(services, stayId, later)

    const late = await saveGuestCard(services, stayId, {
      entryMethod: 'typed',
      identity: DE_ADULT,
      arrivalOn: '2027-01-11',
    })
    if (late.kind !== 'ok') throw new Error('expected ok')
    const confirmed = await confirmGuestCard(services, stayId, {
      guestId: late.guest.id,
      identity: DE_ADULT,
      arrivalOn: '2027-01-11',
    })

    expect(confirmed.kind).toBe('ok')
    const form = await formOf(stayId)
    expect(form.checkIn.counts).toMatchObject({ confirmed: 2, missing: 0 })
  })
})
