// Tests for the alert catalogue: severity, repeat mode, dedupe key and the "no personal data" rule for every kind.
import { describe, expect, test } from 'vitest'
import { stayShortId } from '#/shared/ids'
import { ALERT_KINDS } from './code-lists'
import { ALERT_CATALOGUE } from './alert-kinds'
import type { AlertKind } from './alert-kinds'
import type { AlertSubject, StayRef } from './alert-subject'
import {
  buildAlert,
  classifyAlert,
  dedupeKeyOf,
  problemReportAlertKey,
  stayAlertKey,
} from './build-alert'
import type { AlertContext } from './build-alert'

const ADMIN_ORIGIN = 'https://app.example.com'
// Check-in 15:00 Sofia on 2026-12-20 is 13:00 UTC; the link-failure window is 72 hours.
const CHECK_IN_AT = new Date('2026-12-20T13:00:00Z')
const FAR_NOW = new Date('2026-12-10T08:00:00Z')
const CONTEXT: AlertContext = Object.freeze({
  adminOrigin: ADMIN_ORIGIN,
  now: FAR_NOW,
  linkFailureUrgentHours: 72,
})

const STAY: StayRef = Object.freeze({
  id: '0193a1f2-aaaa-7bbb-8ccc-0123456789ab',
  beds24BookingId: 81_000_001,
  apartmentCode: 'A10',
  arrivalOn: '2026-12-20',
  departureOn: '2026-12-23',
})
const OTHER_STAY: StayRef = Object.freeze({
  ...STAY,
  id: '0193a1f2-bbbb-7ccc-8ddd-0123456789ab',
  beds24BookingId: 81_000_002,
})

/** One sample subject per kind; the completeness test below fails when a kind is added without one. */
const SAMPLES: Readonly<Record<AlertKind, AlertSubject>> = Object.freeze({
  link_not_written: {
    kind: 'link_not_written',
    stay: STAY,
    checkInAt: CHECK_IN_AT,
  },
  link_not_opened: { kind: 'link_not_opened', stay: STAY },
  checkin_missing: { kind: 'checkin_missing', stay: STAY },
  checkin_missing_arrival_day: {
    kind: 'checkin_missing_arrival_day',
    stay: STAY,
  },
  code_unconfirmed: { kind: 'code_unconfirmed', stay: STAY },
  code_failed: { kind: 'code_failed', stay: STAY },
  code_not_working: { kind: 'code_not_working', stay: STAY },
  code_changed: {
    kind: 'code_changed',
    stay: STAY,
    withinProtectionWindow: false,
  },
  held_code: { kind: 'held_code', stay: STAY, overlapsAnotherStay: false },
  revoke_unverified: {
    kind: 'revoke_unverified',
    stay: STAY,
    overlapsAnotherStay: false,
  },
  near_stay_changed: {
    kind: 'near_stay_changed',
    stay: STAY,
    change: 'dates_changed',
  },
  stay_unassigned: {
    kind: 'stay_unassigned',
    stay: { ...STAY, apartmentCode: null },
  },
  problem_report: {
    kind: 'problem_report',
    stay: STAY,
    reportId: '0193a1f2-cccc-7ddd-8eee-0123456789ab',
    category: 'door_access',
  },
  device_offline: {
    kind: 'device_offline',
    apartmentCode: 'A11',
    device: 'hub',
  },
  battery_low: { kind: 'battery_low', apartmentCode: 'A10', device: 'lock' },
  keypad_nearly_full: {
    kind: 'keypad_nearly_full',
    deviceId: 'E7A1F0A2B3C4',
    codeCount: 80,
    codeLimit: 100,
  },
  switchbot_calls_high: {
    kind: 'switchbot_calls_high',
    day: '2026-12-07',
    callsToday: 5200,
    dailyLimit: 10000,
  },
  sync_failing: { kind: 'sync_failing', source: 'webhook' },
  job_stale: {
    kind: 'job_stale',
    job: 'run-alert-checks',
    minutesSinceSuccess: 45,
  },
  esti_reminder: {
    kind: 'esti_reminder',
    stay: STAY,
    guestsNotSubmitted: 2,
    guestsMissing: true,
  },
  lockbox_code_change: { kind: 'lockbox_code_change', stay: STAY },
  unknown_room: { kind: 'unknown_room', roomId: 123456 },
  times_not_set: { kind: 'times_not_set' },
  window_invalid: { kind: 'window_invalid', stay: STAY },
  pin_unavailable: { kind: 'pin_unavailable', stay: STAY },
  device_missing: { kind: 'device_missing', deviceId: 'E7A1F0A2B3C4' },
  code_chat_failed: { kind: 'code_chat_failed', stay: STAY },
  booking_ignored: {
    kind: 'booking_ignored',
    bookingId: 87654321,
    roomId: 123456,
    reason: 'unknown_room',
  },
  link_missing: { kind: 'link_missing', stay: STAY },
  no_access_point: { kind: 'no_access_point', stay: STAY },
  door_codes_paused: {
    kind: 'door_codes_paused',
    staysArrivingSoon: 1,
    codesToRemove: 0,
    firstArrivalOn: '2026-12-10',
  },
})

function build(subject: AlertSubject, context: AlertContext = CONTEXT) {
  const result = buildAlert(subject, context)
  if (!result.ok) throw new Error(`build failed: ${result.error.reason}`)
  return result.value
}

describe('catalogue', () => {
  test('has a sample for every kind', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...ALERT_KINDS].sort())
  })

  test.each([
    ['code_unconfirmed', 'urgent', 1],
    ['code_failed', 'urgent', 1],
    ['code_not_working', 'urgent', 1],
    ['checkin_missing_arrival_day', 'urgent', 1],
    ['near_stay_changed', 'urgent', 0],
    ['stay_unassigned', 'urgent', 0],
    ['problem_report', 'urgent', 0],
    ['device_offline', 'urgent', 0],
    ['link_not_opened', 'normal', 0],
    ['checkin_missing', 'normal', 0],
    ['battery_low', 'normal', 0],
    ['keypad_nearly_full', 'normal', 0],
    ['switchbot_calls_high', 'normal', 0],
    ['sync_failing', 'urgent', 0],
    ['job_stale', 'normal', 0],
    ['esti_reminder', 'normal', 0],
    ['lockbox_code_change', 'normal', 0],
    ['unknown_room', 'normal', 0],
    ['times_not_set', 'urgent', 1],
    ['window_invalid', 'urgent', 1],
    ['pin_unavailable', 'urgent', 1],
    ['device_missing', 'urgent', 0],
    ['code_chat_failed', 'normal', 0],
    ['booking_ignored', 'normal', 0],
    ['link_missing', 'urgent', 1],
    ['no_access_point', 'urgent', 1],
    ['door_codes_paused', 'urgent', 1],
  ] as const)('%s is %s with repeat mode %i', (kind, severity, repeats) => {
    const alert = build(SAMPLES[kind])
    expect(alert.severity).toBe(severity)
    expect(alert.repeats).toBe(repeats)
  })
})

describe('severity that depends on the situation', () => {
  const linkFailure = (checkInAt: Date | null): AlertSubject => ({
    kind: 'link_not_written',
    stay: STAY,
    checkInAt,
  })
  const hoursBefore = (at: Date, hours: number): AlertContext => ({
    ...CONTEXT,
    now: new Date(at.getTime() - hours * 3_600_000),
  })

  test('link not written is normal for a far arrival and urgent for a near one', () => {
    const far = build(linkFailure(CHECK_IN_AT), hoursBefore(CHECK_IN_AT, 73))
    const near = build(linkFailure(CHECK_IN_AT), hoursBefore(CHECK_IN_AT, 72))
    expect([far.severity, near.severity]).toEqual(['normal', 'urgent'])
    expect([far.repeats, near.repeats]).toEqual([0, 0])
  })

  test('link not written without a check-in time counts from the start of the arrival day', () => {
    const startOfArrivalDay = new Date('2026-12-19T22:00:00Z')
    const far = build(linkFailure(null), hoursBefore(startOfArrivalDay, 73))
    const near = build(linkFailure(null), hoursBefore(startOfArrivalDay, 72))
    expect([far.severity, near.severity]).toEqual(['normal', 'urgent'])
  })

  test('link not written uses the urgency setting passed in', () => {
    const context = {
      ...hoursBefore(CHECK_IN_AT, 30),
      linkFailureUrgentHours: 24,
    }
    expect(build(linkFailure(CHECK_IN_AT), context).severity).toBe('normal')
  })

  test('classifyAlert works without an admin link', () => {
    expect(classifyAlert(linkFailure(CHECK_IN_AT), CONTEXT)).toEqual(
      ALERT_CATALOGUE.link_not_written,
    )
  })

  test('changed code is urgent only inside the protection window', () => {
    const outside = build({
      kind: 'code_changed',
      stay: STAY,
      withinProtectionWindow: false,
    })
    const inside = build({
      kind: 'code_changed',
      stay: STAY,
      withinProtectionWindow: true,
    })
    expect([outside.severity, inside.severity]).toEqual(['normal', 'urgent'])
  })

  test('held code is always urgent and repeats until resolved only when it overlaps another stay', () => {
    const alone = build({
      kind: 'held_code',
      stay: STAY,
      overlapsAnotherStay: false,
    })
    const overlap = build({
      kind: 'held_code',
      stay: STAY,
      overlapsAnotherStay: true,
    })
    expect([alone.severity, alone.repeats]).toEqual(['urgent', 0])
    expect([overlap.severity, overlap.repeats]).toEqual(['urgent', 2])
  })

  test('revoke unverified is urgent and repeats (mode 2) only when it overlaps another stay', () => {
    const alone = build({
      kind: 'revoke_unverified',
      stay: STAY,
      overlapsAnotherStay: false,
    })
    const overlap = build({
      kind: 'revoke_unverified',
      stay: STAY,
      overlapsAnotherStay: true,
    })
    expect([alone.severity, alone.repeats]).toEqual(['normal', 0])
    expect([overlap.severity, overlap.repeats]).toEqual(['urgent', 2])
  })
})

describe('dedupe', () => {
  test('is stable: the same subject gives the same key', () => {
    expect(build(SAMPLES.code_unconfirmed).dedupeKey).toBe(
      build(SAMPLES.code_unconfirmed).dedupeKey,
    )
  })

  test('differs by kind for one stay', () => {
    expect(build(SAMPLES.code_unconfirmed).dedupeKey).not.toBe(
      build(SAMPLES.code_failed).dedupeKey,
    )
  })

  test('differs by stay for one kind', () => {
    const a = build({ kind: 'link_not_opened', stay: STAY })
    const b = build({ kind: 'link_not_opened', stay: OTHER_STAY })
    expect(a.dedupeKey).not.toBe(b.dedupeKey)
  })

  test('problemReportAlertKey is the key a problem report alert gets', () => {
    const reportId = '0193a1f2-cccc-7ddd-8eee-0123456789a1'
    const built = build({ ...SAMPLES.problem_report, reportId } as AlertSubject)
    expect(built.dedupeKey).toBe(problemReportAlertKey(reportId))
  })

  test('does not change with the severity flags: one open alert per subject and kind', () => {
    const subject: AlertSubject = {
      kind: 'link_not_written',
      stay: STAY,
      checkInAt: CHECK_IN_AT,
    }
    const near = build(subject, { ...CONTEXT, now: CHECK_IN_AT })
    const far = build(subject)
    expect(near.severity).not.toBe(far.severity)
    expect(near.dedupeKey).toBe(far.dedupeKey)
  })

  test.each([
    ['dates_changed', 'room_moved'],
    ['cancelled', 'dates_changed'],
  ] as const)(
    'near stay changed keeps %s and %s apart, so a second change is not dropped',
    (first, second) => {
      const key = (change: typeof first | typeof second): string =>
        dedupeKeyOf({ kind: 'near_stay_changed', stay: STAY, change })
      expect(key(first)).not.toBe(key(second))
    },
  )

  test('near stay changed with the same change gives the same key', () => {
    const subject: AlertSubject = {
      kind: 'near_stay_changed',
      stay: STAY,
      change: 'room_moved',
    }
    expect(dedupeKeyOf(subject)).toBe(dedupeKeyOf({ ...subject }))
  })

  test.each([
    'link_not_written',
    'link_not_opened',
    'checkin_missing',
    'checkin_missing_arrival_day',
    'esti_reminder',
  ] as const)('stayAlertKey gives the key of a %s alert', (kind) => {
    const sample = SAMPLES[kind] as AlertSubject & { readonly stay: StayRef }
    expect(stayAlertKey(kind, sample.stay.id)).toBe(dedupeKeyOf(sample))
  })

  test('keeps two devices apart for the same kind', () => {
    const a = build({
      ...SAMPLES.device_missing,
      deviceId: 'AAAA11112222',
    } as AlertSubject)
    const b = build({
      ...SAMPLES.device_missing,
      deviceId: 'BBBB11112222',
    } as AlertSubject)
    expect(a.dedupeKey).not.toBe(b.dedupeKey)
  })

  test('keeps hub and keypad of one apartment apart', () => {
    const hub = build({
      kind: 'device_offline',
      apartmentCode: 'A10',
      device: 'hub',
    })
    const keypad = build({
      kind: 'device_offline',
      apartmentCode: 'A10',
      device: 'keypad',
    })
    expect(hub.dedupeKey).not.toBe(keypad.dedupeKey)
  })

  test('keeps two problem reports of one stay apart', () => {
    const a = build({
      ...SAMPLES.problem_report,
      reportId: '0193a1f2-cccc-7ddd-8eee-0123456789a1',
    } as AlertSubject)
    const b = build({
      ...SAMPLES.problem_report,
      reportId: '0193a1f2-cccc-7ddd-8eee-0123456789a2',
    } as AlertSubject)
    expect(a.dedupeKey).not.toBe(b.dedupeKey)
  })

  test('all sample keys are unique', () => {
    const keys = ALERT_KINDS.map((kind) => build(SAMPLES[kind]).dedupeKey)
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('records the subject type and id for the alert row', () => {
    const alert = build(SAMPLES.code_unconfirmed)
    expect([alert.subjectType, alert.subjectId]).toEqual(['stay', STAY.id])
  })
})

describe('text', () => {
  test.each(ALERT_KINDS)(
    '%s has a title and a body with the admin link',
    (kind) => {
      const alert = build(SAMPLES[kind])
      expect(alert.title.length).toBeGreaterThan(0)
      expect(alert.title.length).toBeLessThanOrEqual(120)
      expect(alert.body).toContain(`${ADMIN_ORIGIN}/admin`)
      expect(alert.kind).toBe(kind)
    },
  )

  test('stay alerts name the stay short id, apartment and dates', () => {
    const alert = build(SAMPLES.code_unconfirmed)
    expect(alert.body).toContain(stayShortId(STAY.beds24BookingId))
    expect(alert.body).toContain('A10')
    expect(alert.body).toContain('2026-12-20')
    expect(alert.body).toContain('2026-12-23')
  })

  test('an unassigned stay says it has no apartment', () => {
    expect(build(SAMPLES.stay_unassigned).body).toContain('no apartment')
  })

  test('a problem report carries its category and nothing else of the report', () => {
    const alert = build(SAMPLES.problem_report)
    expect(alert.body).toContain('door_access')
  })

  test('a keypad alert carries the device id and the counts', () => {
    const body = build(SAMPLES.keypad_nearly_full).body
    expect(body).toContain('E7A1F0A2B3C4')
    expect(body).toContain('80')
    expect(body).toContain('100')
  })

  test('a missing device alert names the device', () => {
    expect(build(SAMPLES.device_missing).body).toContain('E7A1F0A2B3C4')
  })

  test('a missing device alert covers both causes: not in the device list, or listed without its codes', () => {
    const { body } = build(SAMPLES.device_missing)
    expect(body).toContain('not in the device list')
    expect(body).toContain('without its list of codes')
  })

  test('a missing link alert no longer blames GUEST_ORIGIN or an unset cut-over date', () => {
    const { body } = build(SAMPLES.link_missing)
    expect(body).not.toContain('GUEST_ORIGIN')
    expect(body).not.toContain('is not set')
    expect(body).toContain('links.cutover_on')
  })

  test('a chat send that failed tells the owner to send the code by hand', () => {
    const alert = build(SAMPLES.code_chat_failed)
    expect(alert.body).toContain('A10')
    expect(alert.body.toLowerCase()).toContain('by hand')
  })

  test.each([
    ['unknown_room', 'not an apartment here'],
    ['other_property', 'another Beds24 property'],
    ['owner_block', 'owner block'],
    ['future_time', 'change dated in the future'],
  ] as const)(
    'an ignored booking (%s) names the booking and why',
    (reason, phrase) => {
      const alert = build({
        kind: 'booking_ignored',
        bookingId: 87654321,
        roomId: reason === 'unknown_room' ? 123456 : null,
        reason,
      })
      expect(`${alert.title} ${alert.body}`).toContain('87654321')
      expect(alert.body).toContain(phrase)
    },
  )

  test('the ЕСТИ reminder says how many guests are not submitted and whether guests are missing', () => {
    const body = build(SAMPLES.esti_reminder).body
    expect(body).toContain('2')
    expect(body.toLowerCase()).toContain('missing')
  })

  test('missing guest details alone say why there is no row to export', () => {
    const alert = build({
      kind: 'esti_reminder',
      stay: STAY,
      guestsMissing: true,
      guestsNotSubmitted: 0,
    })
    expect(alert.title).toContain('ЕСТИ needs guest details')
    expect(alert.body).toContain('no row to export')
    expect(alert.body).not.toContain('0 guests')
    expect(alert.body).not.toContain('Register them now')
  })
})

describe('no personal data', () => {
  const PIN_LIKE = /\b\d{6,12}\b/

  test.each(ALERT_KINDS)('%s output holds no PIN-like number', (kind) => {
    const alert = build(SAMPLES[kind])
    // The long numbers allowed are the Beds24 room and booking ids the unknown_room and booking_ignored samples pass
    // on purpose.
    const text = `${alert.title}\n${alert.body}`
      .replace('123456', '')
      .replace('87654321', '')
    expect(text).not.toMatch(PIN_LIKE)
  })

  test('the types refuse names, PINs and report text', () => {
    // `pnpm typecheck` checks these: each expect-error must keep matching an error, or the check fails.
    const withName: AlertSubject = {
      kind: 'link_not_opened',
      stay: STAY,
      // @ts-expect-error no guest name on a stay subject
      guestName: 'Ivan Petrov',
    }
    const withPin: AlertSubject = {
      kind: 'code_unconfirmed',
      stay: STAY,
      // @ts-expect-error no PIN on a stay subject
      pin: '493817',
    }
    const withText: AlertSubject = {
      kind: 'problem_report',
      stay: STAY,
      reportId: STAY.id,
      category: 'other',
      // @ts-expect-error report text is not a field; only the category is
      message: 'The door is stuck',
    }
    const badCategory: AlertSubject = {
      kind: 'problem_report',
      stay: STAY,
      reportId: STAY.id,
      // @ts-expect-error a category outside the list cannot carry free text
      category: 'Ivan says hi',
    }
    expect([withName, withPin, withText, badCategory]).toHaveLength(4)
  })

  test('the booking id never appears in the output: only its short id does', () => {
    for (const kind of ALERT_KINDS) {
      const alert = build(SAMPLES[kind])
      const text = `${alert.title}\n${alert.body}\n${alert.dedupeKey}`
      expect(text, kind).not.toContain(String(STAY.beds24BookingId))
    }
  })
})

describe('the admin link', () => {
  test.each([
    ['a stay alert', SAMPLES.code_unconfirmed, `/admin/stays/${STAY.id}`],
    ['an ЕСТИ reminder', SAMPLES.esti_reminder, '/admin/esti'],
    ['a problem report', SAMPLES.problem_report, '/admin/problems'],
    ['a device alert', SAMPLES.device_offline, '/admin/alerts'],
    ['a job alert', SAMPLES.job_stale, '/admin/alerts'],
    ['the times alert', SAMPLES.times_not_set, '/admin/settings'],
  ])('is built from the subject for %s', (_label, subject, path) => {
    const body = build(subject).body
    expect(body.split('\n').at(-1)).toBe(`${ADMIN_ORIGIN}${path}`)
  })

  test('refuses an admin origin that is not a bare origin', () => {
    for (const adminOrigin of [
      '',
      'app.example.com',
      'https://app.example.com/',
      'https://app.example.com/admin',
      'https://app.example.com?x=1',
      'javascript:alert(1)',
    ]) {
      const result = buildAlert(SAMPLES.code_unconfirmed, {
        ...CONTEXT,
        adminOrigin,
      })
      expect(result.ok, adminOrigin).toBe(false)
    }
  })

  test('the admin origin is a parameter: a localhost origin works for development', () => {
    const context = { ...CONTEXT, adminOrigin: 'http://localhost:3000' }
    const built = build(SAMPLES.job_stale, context)
    expect(built.body.split('\n').at(-1)).toBe(
      'http://localhost:3000/admin/alerts',
    )
  })
})
