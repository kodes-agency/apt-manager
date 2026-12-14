// The run-time guard behind the "no personal data" rule: every string that can reach an alert's title, body,
// subject id or dedupe key is a row id, a closed code or a member of a closed list. Free text, a link token, an ЕГН
// and a lower-case name all fail.
import { describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import type { AlertSubject, StayRef } from './alert-subject'
import { buildAlert } from './build-alert'
import type { AlertContext } from './build-alert'
import { isSubjectIdFor, invalidSubjectReason } from './validate-subject'

const CONTEXT: AlertContext = Object.freeze({
  adminOrigin: 'https://app.example.com',
  now: new Date('2026-12-10T08:00:00Z'),
  linkFailureUrgentHours: 72,
})
const STAY: StayRef = Object.freeze({
  id: newId(),
  beds24BookingId: 81_000_001,
  apartmentCode: 'A10',
  arrivalOn: '2026-12-20',
  departureOn: '2026-12-23',
})
const TOKEN = 'k7Qx2-AbC_9fGh1JkLmNoPqRsTuVwXyZ0123456789a'
const EGN = '8503070001'
const NAME = 'Ivanov'

/** Subjects built with deliberately wrong run-time values (the types forbid them; a caller might still cast). */
function refused(subject: unknown): string | null {
  return invalidSubjectReason(subject as AlertSubject)
}
const stayWith = (
  change: Partial<Record<keyof StayRef, unknown>>,
): unknown => ({
  kind: 'link_not_opened',
  stay: { ...STAY, ...change },
})

describe('the stay a subject points at', () => {
  test('accepts a row id, a booking id and an apartment code', () => {
    expect(refused({ kind: 'link_not_opened', stay: STAY })).toBeNull()
  })

  test('accepts a stay without an apartment', () => {
    expect(refused(stayWith({ apartmentCode: null }))).toBeNull()
  })

  test.each([
    ['a link token as the stay id', { id: TOKEN }],
    ['an EGN as the stay id', { id: EGN }],
    ['an upper-case stay id', { id: STAY.id.toUpperCase() }],
    ['a short id string in place of the booking id', { beds24BookingId: NAME }],
    ['an EGN-like string as the booking id', { beds24BookingId: EGN }],
    ['a booking id of zero', { beds24BookingId: 0 }],
    ['a negative booking id', { beds24BookingId: -5 }],
    ['a fractional booking id', { beds24BookingId: 1.5 }],
    ['an unsafe booking id', { beds24BookingId: 2 ** 60 }],
    ['NaN as the booking id', { beds24BookingId: Number.NaN }],
    ['a token as the apartment code', { apartmentCode: TOKEN }],
    ['an EGN as the apartment code', { apartmentCode: EGN }],
    ['a name as the apartment code', { apartmentCode: NAME }],
    ['a lower-case apartment code', { apartmentCode: 'a10' }],
    ['an apartment code with a space', { apartmentCode: 'A10 ' }],
    ['a three-digit apartment code', { apartmentCode: 'A100' }],
    ['an empty apartment code', { apartmentCode: '' }],
    ['a day that is not a calendar day', { arrivalOn: 'Ivan' }],
    ['a departure that is not a calendar day', { departureOn: '2026-02-30' }],
  ])('refuses %s', (_label, change) => {
    expect(refused(stayWith(change))).not.toBeNull()
  })

  test('a reason names the field and never echoes the value', () => {
    const reason = refused(stayWith({ apartmentCode: NAME }))
    expect(reason).toContain('apartmentCode')
    expect(reason).not.toContain(NAME)
  })
})

describe('apartment and device codes', () => {
  const offline = (change: object): unknown => ({
    kind: 'device_offline',
    apartmentCode: 'A11',
    device: 'hub',
    ...change,
  })

  test.each([
    ['a link token', TOKEN],
    ['an EGN', EGN],
    ['a name', NAME],
    ['a capitalised name', 'Ivan'],
    ['free text', 'Ivan Petrov'],
    ['an apartment code with a suffix', 'A10-ivan'],
  ])(
    'device alerts refuse %s as the apartment code',
    (_label, apartmentCode) => {
      expect(refused(offline({ apartmentCode }))).not.toBeNull()
      expect(
        refused({ kind: 'battery_low', apartmentCode, device: 'lock' }),
      ).not.toBeNull()
    },
  )

  test.each([
    ['a link token', TOKEN],
    ['an EGN', EGN],
    ['a name', NAME],
    ['a lower-case MAC', 'e7a1f0a2b3c4'],
    ['a MAC with colons', 'E7:A1:F0:A2:B3:C4'],
    ['a short MAC', 'E7A1F0A2B3C'],
    ['a long MAC', 'E7A1F0A2B3C4D'],
    ['a non-hex letter', 'E7A1F0A2B3CG'],
  ])('refuses %s as a device id', (_label, deviceId) => {
    expect(refused({ kind: 'device_missing', deviceId })).not.toBeNull()
    expect(
      refused({
        kind: 'keypad_nearly_full',
        deviceId,
        codeCount: 1,
        codeLimit: 2,
      }),
    ).not.toBeNull()
  })

  test('accepts a SwitchBot device id', () => {
    expect(
      refused({ kind: 'device_missing', deviceId: 'E7A1F0A2B3C4' }),
    ).toBeNull()
  })
})

describe('fields that are closed lists', () => {
  test.each([
    [
      'device_offline.device',
      { kind: 'device_offline', apartmentCode: 'A10', device: NAME },
    ],
    [
      'battery_low.device',
      { kind: 'battery_low', apartmentCode: 'A10', device: 'hub' },
    ],
    [
      'near_stay_changed.change',
      { kind: 'near_stay_changed', stay: STAY, change: NAME },
    ],
    ['sync_failing.source', { kind: 'sync_failing', source: NAME }],
    [
      'problem_report.category',
      { kind: 'problem_report', stay: STAY, reportId: newId(), category: NAME },
    ],
    [
      'esti_reminder.guestsMissing',
      {
        kind: 'esti_reminder',
        stay: STAY,
        guestsNotSubmitted: 1,
        guestsMissing: NAME,
      },
    ],
    [
      'held_code.overlapsAnotherStay',
      { kind: 'held_code', stay: STAY, overlapsAnotherStay: 'yes' },
    ],
    [
      'revoke_unverified.overlapsAnotherStay',
      { kind: 'revoke_unverified', stay: STAY, overlapsAnotherStay: 1 },
    ],
    [
      'code_changed.withinProtectionWindow',
      { kind: 'code_changed', stay: STAY, withinProtectionWindow: NAME },
    ],
  ])('refuses free text in %s', (_label, subject) => {
    expect(refused(subject)).not.toBeNull()
  })

  test.each([
    ['unknown_room.roomId zero', { kind: 'unknown_room', roomId: 0 }],
    [
      'unknown_room.roomId over ten digits',
      { kind: 'unknown_room', roomId: 10 ** 10 },
    ],
    ['unknown_room.roomId fractional', { kind: 'unknown_room', roomId: 1.5 }],
    [
      'booking_ignored.bookingId zero',
      {
        kind: 'booking_ignored',
        bookingId: 0,
        roomId: null,
        reason: 'owner_block',
      },
    ],
    [
      'booking_ignored.bookingId as text',
      {
        kind: 'booking_ignored',
        bookingId: '123',
        roomId: null,
        reason: 'owner_block',
      },
    ],
    [
      'booking_ignored.roomId fractional',
      {
        kind: 'booking_ignored',
        bookingId: 5,
        roomId: 1.5,
        reason: 'unknown_room',
      },
    ],
    [
      'booking_ignored.reason free text',
      { kind: 'booking_ignored', bookingId: 5, roomId: null, reason: NAME },
    ],
    [
      'door_codes_paused.staysArrivingSoon negative',
      {
        kind: 'door_codes_paused',
        staysArrivingSoon: -1,
        codesToRemove: 0,
        firstArrivalOn: null,
      },
    ],
    [
      'door_codes_paused.firstArrivalOn free text',
      {
        kind: 'door_codes_paused',
        staysArrivingSoon: 1,
        codesToRemove: 0,
        firstArrivalOn: NAME,
      },
    ],
  ])('refuses %s', (_label, subject) => {
    expect(refused(subject)).not.toBeNull()
  })

  test('accepts a room id the stored subject id can hold', () => {
    expect(refused({ kind: 'unknown_room', roomId: 9_999_999_999 })).toBeNull()
  })

  test('accepts an ignored booking with or without a room', () => {
    expect(
      refused({
        kind: 'booking_ignored',
        bookingId: 9_999_999_999,
        roomId: null,
        reason: 'other_property',
      }),
    ).toBeNull()
    expect(
      refused({
        kind: 'booking_ignored',
        bookingId: 5,
        roomId: 7,
        reason: 'unknown_room',
      }),
    ).toBeNull()
  })

  test('accepts an ignored booking whose change is dated in the future', () => {
    expect(
      refused({
        kind: 'booking_ignored',
        bookingId: 5,
        roomId: null,
        reason: 'future_time',
      }),
    ).toBeNull()
  })
})

describe('buildAlert with refused input', () => {
  test('returns the reason and no alert', () => {
    const result = buildAlert(
      { kind: 'device_missing', deviceId: EGN },
      CONTEXT,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.reason).not.toContain(EGN)
  })
})

describe('isSubjectIdFor (what a stored subject id may look like)', () => {
  test.each([
    ['stay', newId()],
    ['problem_report', newId()],
    ['job', 'run-alert-checks'],
    ['room', '761494'],
    ['booking', '87654321'],
    ['apartment', 'A10:hub'],
    ['apartment', 'A11:keypad'],
    ['apartment', 'A10:lock'],
    ['integration', 'switchbot:device:E7A1F0A2B3C4'],
    ['integration', 'switchbot:2026-12-07'],
    ['integration', 'beds24:webhook'],
    ['integration', 'settings:stay_times'],
    ['integration', 'beds24:pull:unauthorized'],
    ['integration', 'switchbot:credentials'],
    ['integration', 'data_key:lead_names'],
    ['integration', 'automation:door_codes'],
  ] as const)('accepts %s %s', (type, id) => {
    expect(isSubjectIdFor(type, id)).toBe(true)
  })

  test.each([
    ['stay', TOKEN],
    ['stay', EGN],
    ['problem_report', NAME],
    ['job', NAME],
    ['room', '12345678901'],
    ['room', 'x'],
    ['booking', NAME],
    ['booking', '12345678901'],
    ['apartment', NAME],
    ['apartment', 'Ivanov:hub'],
    ['apartment', 'A10:Ivan'],
    ['apartment', EGN],
    ['integration', TOKEN],
    ['integration', `switchbot:device:${EGN}`],
    ['integration', 'switchbot:2026-02-30'],
    ['integration', 'beds24:Ivan'],
    ['integration', 'settings:Ivan'],
    ['integration', 'beds24:pull:Ivan'],
    ['integration', 'data_key:Ivan'],
  ] as const)('refuses %s %s', (type, id) => {
    expect(isSubjectIdFor(type, id)).toBe(false)
  })
})
