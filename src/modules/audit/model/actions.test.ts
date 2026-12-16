// The audit action catalogue: each action accepts only its own short, non-personal details.
import { describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import {
  AUDIT_ACTIONS,
  AUDIT_SUBJECT_TYPES,
  auditDetailsSchema,
  auditSubjectTypeOf,
  isAuditSubjectId,
} from './actions'

const ROW = newId()
const OTHER_ROW = newId()

describe('audit action catalogue', () => {
  test('completion details accept the original format and a valid check-in reference only', () => {
    const schema = auditDetailsSchema('check_in_completed')
    const legacy = { guestCount: 1, houseRulesVersion: 3 }
    expect(schema.parse(legacy)).toEqual(legacy)
    expect(schema.parse({ ...legacy, checkInId: ROW })).toEqual({
      ...legacy,
      checkInId: ROW,
    })
    expect(
      schema.safeParse({ ...legacy, checkInId: 'not a row id' }).success,
    ).toBe(false)
  })
  test('lists the actions the docs require', () => {
    for (const action of [
      'guest_data_viewed',
      'guest_entered',
      'guest_edited',
      'esti_exported',
      'esti_batch_marked_submitted',
      'access_released',
      'code_not_working_pressed',
      'code_revoked',
      'door_code_renewed',
      'guest_data_erased',
      'link_replaced',
      'settings_changed',
      'link_revoked',
      'stay_times_overridden',
      'stay_marked_no_show',
      'stay_left_early',
      'esti_batch_discarded',
      'esti_correction_done',
      'lockbox_code_shown',
      'access_point_changed',
      'apartment_changed',
      'alert_acknowledged',
    ]) {
      expect(AUDIT_ACTIONS).toContain(action)
    }
  })

  test('accepts valid details', () => {
    const parsed = auditDetailsSchema('settings_changed').safeParse({
      key: 'access.lead_hours',
    })
    expect(parsed.success).toBe(true)
  })

  test('refuses extra keys on every action', () => {
    for (const action of AUDIT_ACTIONS) {
      const parsed = auditDetailsSchema(action).safeParse({ surprise: 1 })
      expect(parsed.success, action).toBe(false)
    }
  })

  test.each([
    [
      'guest_edited',
      { guestId: ROW, fields: ['birth_date'], firstName: 'Ann' },
    ],
    ['access_released', { apartmentCode: 'A10', pin: '123456' }],
    [
      'link_replaced',
      { linkId: ROW, previousLinkId: OTHER_ROW, url: 'https://x/s/t' },
    ],
    [
      'guest_data_erased',
      { scope: 'owner_request', guestCount: 2, mrz: 'P<BGR' },
    ],
  ] as const)('refuses personal fields on %s', (action, details) => {
    expect(auditDetailsSchema(action).safeParse(details).success).toBe(false)
  })

  test('refuses a setting key that is not a dotted key name', () => {
    const schema = auditDetailsSchema('settings_changed')
    expect(schema.safeParse({ key: 'a value with spaces' }).success).toBe(false)
    expect(schema.safeParse({ key: '' }).success).toBe(false)
  })

  test.each([
    ['a link token', 'k7Qx2-AbC_9fGh1JkLmNoPqRsTuVwXyZ0123456789ab'],
    ['an EGN', '8503070001'],
    ['a name', 'Ivan Petrov'],
    ['an upper-case row id', ROW.toUpperCase()],
    ['an over-long value', 'x'.repeat(200)],
  ])('refuses %s in an id field', (_label, value) => {
    expect(
      auditDetailsSchema('guest_entered').safeParse({ guestId: value }).success,
    ).toBe(false)
  })

  test('accepts a row id in an id field', () => {
    expect(
      auditDetailsSchema('guest_entered').safeParse({ guestId: ROW }).success,
    ).toBe(true)
  })

  test('refuses non-integer counts', () => {
    expect(
      auditDetailsSchema('esti_exported').safeParse({
        batchId: ROW,
        rowCount: 1.5,
      }).success,
    ).toBe(false)
  })

  test('refuses an unknown erase scope', () => {
    expect(
      auditDetailsSchema('guest_data_erased').safeParse({
        scope: 'whatever',
        guestCount: 1,
      }).success,
    ).toBe(false)
  })
})

describe('code_revoked reason', () => {
  test.each([
    'cancelled',
    'dates_changed',
    'room_changed',
    'no_show',
    'new_code',
    'owner',
  ])('accepts the grant revoke reason %s', (reason) => {
    expect(
      auditDetailsSchema('code_revoked').safeParse({ grantId: ROW, reason })
        .success,
    ).toBe(true)
  })

  test.each([
    '',
    'Has Space',
    'UPPER',
    'a'.repeat(33),
    'with-dash',
    'x1',
    'ivan_petrov_called_me',
    'rotated',
  ])('refuses %j as a reason', (reason) => {
    expect(
      auditDetailsSchema('code_revoked').safeParse({ grantId: ROW, reason })
        .success,
    ).toBe(false)
  })
})

describe('link_revoked reason', () => {
  test.each(['rotated', 'cancelled'])('accepts %s', (reason) => {
    expect(
      auditDetailsSchema('link_revoked').safeParse({ linkId: ROW, reason })
        .success,
    ).toBe(true)
  })

  test.each(['guest_ivan_petrov', 'owner', '', 'Rotated'])(
    'refuses %j',
    (reason) => {
      expect(
        auditDetailsSchema('link_revoked').safeParse({ linkId: ROW, reason })
          .success,
      ).toBe(false)
    },
  )
})

describe('apartment codes', () => {
  const NOT_CODES = [
    '8503070001',
    'Ivanov',
    'Ivan Petrov',
    'a10',
    'A1',
    'A100',
    'A10 ',
    'k7Qx2-AbC_9fGh1JkLmNoPqRsTuVwXyZ0123456789a',
    '',
  ]

  test.each(NOT_CODES)('refuses %j on every action that has one', (code) => {
    expect(
      auditDetailsSchema('code_not_working_pressed').safeParse({
        apartmentCode: code,
      }).success,
    ).toBe(false)
    expect(
      auditDetailsSchema('access_released').safeParse({ apartmentCode: code })
        .success,
    ).toBe(false)
    expect(
      auditDetailsSchema('door_code_renewed').safeParse({
        apartmentCode: code,
        newGrantId: ROW,
      }).success,
    ).toBe(false)
  })

  test.each(['A10', 'A11'])('accepts %s', (code) => {
    expect(
      auditDetailsSchema('code_not_working_pressed').safeParse({
        apartmentCode: code,
      }).success,
    ).toBe(true)
  })
})

describe('field names are closed lists per entity', () => {
  test.each([
    ['guest_edited', { guestId: ROW }, 'birth_date'],
    ['access_point_changed', { accessPointId: ROW }, 'static_code'],
    ['apartment_changed', { apartmentId: ROW }, 'esti_avg_night_price'],
  ] as const)('%s accepts a known field', (action, base, field) => {
    expect(
      auditDetailsSchema(action).safeParse({ ...base, fields: [field] })
        .success,
    ).toBe(true)
  })

  test.each([
    ['guest_edited', { guestId: ROW }],
    ['access_point_changed', { accessPointId: ROW }],
    ['apartment_changed', { apartmentId: ROW }],
  ] as const)('%s refuses names, numbers and repeats', (action, base) => {
    const schema = auditDetailsSchema(action)
    for (const fields of [
      ['ivan', 'petrov'],
      ['ivanov'],
      ['4821'],
      [],
      Array.from({ length: 30 }, () => 'ivan'),
      ['name', 'name'],
      ['birth_date', 'birth_date'],
    ]) {
      expect(schema.safeParse({ ...base, fields }).success, `${fields}`).toBe(
        false,
      )
    }
  })

  test('a field of one entity is not accepted for another', () => {
    expect(
      auditDetailsSchema('guest_edited').safeParse({
        guestId: ROW,
        fields: ['static_code'],
      }).success,
    ).toBe(false)
  })
})

describe('settings_changed key', () => {
  test.each(['ivan.petrov', 'a.' + 'b'.repeat(10_000), 'access.unknown'])(
    'refuses %j',
    (key) => {
      expect(
        auditDetailsSchema('settings_changed').safeParse({ key }).success,
      ).toBe(false)
    },
  )

  test('accepts a real setting key', () => {
    expect(isAuditSubjectId('setting', 'contact.emergency_phone')).toBe(true)
    expect(isAuditSubjectId('setting', 'ivan.petrov')).toBe(false)
  })
})

describe('every action needs its subject', () => {
  test('each action names exactly one subject type', () => {
    for (const action of AUDIT_ACTIONS) {
      expect(AUDIT_SUBJECT_TYPES, action).toContain(auditSubjectTypeOf(action))
    }
  })

  test.each([
    ['stay_marked_no_show', 'stay'],
    ['stay_left_early', 'stay'],
    ['stay_times_overridden', 'stay'],
    ['access_released', 'stay'],
    ['code_not_working_pressed', 'stay'],
    ['check_in_completed', 'stay'],
    ['house_rules_accepted', 'stay'],
    ['guest_data_viewed', 'stay'],
    ['guest_data_erased', 'stay'],
    ['guest_entered', 'guest'],
    ['guest_edited', 'guest'],
    ['settings_changed', 'setting'],
    ['esti_exported', 'esti_batch'],
    ['access_point_changed', 'access_point'],
    ['apartment_changed', 'apartment'],
    ['alert_acknowledged', 'alert'],
  ] as const)('%s is about a %s', (action, type) => {
    expect(auditSubjectTypeOf(action)).toBe(type)
  })
})

describe('access_released', () => {
  test('works without an apartment code (an unassigned stay)', () => {
    expect(auditDetailsSchema('access_released').safeParse({}).success).toBe(
      true,
    )
  })

  test('still refuses an apartment code that is not an apartment code', () => {
    expect(
      auditDetailsSchema('access_released').safeParse({
        apartmentCode: 'Ivan Petrov',
      }).success,
    ).toBe(false)
  })
})

describe('the owner actions added with decision 13', () => {
  test.each([
    ['link_revoked', { linkId: ROW, reason: 'rotated' }],
    ['stay_times_overridden', { fields: ['check_in', 'check_out'] }],
    ['stay_marked_no_show', {}],
    ['stay_left_early', { leftEarlyOn: '2026-12-21' }],
    ['esti_batch_discarded', { batchId: ROW, rowCount: 2 }],
    ['lockbox_code_shown', { accessPointId: ROW }],
    ['access_point_changed', { accessPointId: ROW, fields: ['static_code'] }],
    [
      'apartment_changed',
      { apartmentId: ROW, fields: ['esti_avg_night_price'] },
    ],
    ['alert_acknowledged', { alertId: ROW }],
  ] as const)('%s accepts its details', (action, details) => {
    expect(auditDetailsSchema(action).safeParse(details).success).toBe(true)
  })

  test('access_point_changed carries field names, never values', () => {
    const schema = auditDetailsSchema('access_point_changed')
    expect(
      schema.safeParse({ accessPointId: ROW, fields: ['4821'] }).success,
    ).toBe(false)
    expect(
      schema.safeParse({ accessPointId: ROW, fields: [], value: 'x' }).success,
    ).toBe(false)
    expect(schema.safeParse({ accessPointId: ROW, fields: [] }).success).toBe(
      false,
    )
  })

  test('stay_left_early needs a real calendar day', () => {
    expect(
      auditDetailsSchema('stay_left_early').safeParse({
        leftEarlyOn: '2026-02-30',
      }).success,
    ).toBe(false)
  })
})

describe('the owner actions the flows needed (2026-12-08)', () => {
  test.each([
    ['stay_no_show_cleared', {}, 'stay'],
    ['stay_left_early_cleared', {}, 'stay'],
    ['stay_times_override_cleared', { fields: ['check_out'] }, 'stay'],
    ['link_resent', { linkId: ROW }, 'guest_link'],
    ['code_retried', { grantId: ROW }, 'stay'],
    ['code_sent_by_hand', { grantId: ROW }, 'stay'],
    ['esti_correction_done', { stayId: ROW }, 'registration'],
  ] as const)(
    '%s accepts its details and has its subject type',
    (action, details, subject) => {
      expect(auditDetailsSchema(action).safeParse(details).success).toBe(true)
      expect(auditSubjectTypeOf(action)).toBe(subject)
    },
  )

  test('code_sent_by_hand names the grant only: never the PIN', () => {
    expect(
      auditDetailsSchema('code_sent_by_hand').safeParse({
        grantId: ROW,
        pin: '123456',
      }).success,
    ).toBe(false)
  })

  test('esti_correction_done no longer takes a batch: a correction is one registration row', () => {
    expect(
      auditDetailsSchema('esti_correction_done').safeParse({
        batchId: ROW,
        rowCount: 1,
      }).success,
    ).toBe(false)
  })
})

describe('the owner actions for alerts, the lockbox, code messages and ЕСТИ ids (2026-12-08)', () => {
  test.each([
    ['alert_resolved', { kind: 'code_not_working' }, 'alert'],
    ['esti_registration_id_set', {}, 'registration'],
    ['lockbox_code_revealed', {}, 'access_point'],
    ['code_message_viewed', {}, 'stay'],
  ] as const)(
    '%s accepts its details and has its subject type',
    (action, details, subject) => {
      expect(auditDetailsSchema(action).safeParse(details).success).toBe(true)
      expect(auditSubjectTypeOf(action)).toBe(subject)
    },
  )

  test('alert_resolved takes a known alert kind only, never text', () => {
    const schema = auditDetailsSchema('alert_resolved')
    expect(schema.safeParse({ kind: 'Ivan Petrov' }).success).toBe(false)
    expect(schema.safeParse({}).success).toBe(false)
  })

  test('the reveal, the code message and the ЕСТИ id carry nothing: never the code, PIN or id', () => {
    expect(
      auditDetailsSchema('lockbox_code_revealed').safeParse({ code: '4821' })
        .success,
    ).toBe(false)
    expect(
      auditDetailsSchema('code_message_viewed').safeParse({ pin: '123456' })
        .success,
    ).toBe(false)
    expect(
      auditDetailsSchema('esti_registration_id_set').safeParse({
        estiRegistrationId: 'R-1',
      }).success,
    ).toBe(false)
  })
})

describe('test_alert_sent (go-live gate 6)', () => {
  test('carries one outcome per channel, about the alert channels', () => {
    const schema = auditDetailsSchema('test_alert_sent')
    expect(
      schema.safeParse({ telegram: 'sent', email: 'failed_unauthorized' })
        .success,
    ).toBe(true)
    expect(
      schema.safeParse({ telegram: 'not_set_up', email: 'sent' }).success,
    ).toBe(true)
    expect(auditSubjectTypeOf('test_alert_sent')).toBe('integration')
    expect(isAuditSubjectId('integration', 'alert_channels')).toBe(true)
    expect(isAuditSubjectId('integration', 'Ivan Petrov')).toBe(false)
  })

  test('refuses free text, a missing channel or an extra field', () => {
    const schema = auditDetailsSchema('test_alert_sent')
    expect(schema.safeParse({ telegram: 'sent' }).success).toBe(false)
    expect(
      schema.safeParse({ telegram: 'sent', email: 'bounced: a@b.c' }).success,
    ).toBe(false)
    expect(
      schema.safeParse({ telegram: 'sent', email: 'sent', chatId: '1' })
        .success,
    ).toBe(false)
  })
})

describe('problem reports', () => {
  const REPORT = '0193a1f2-cccc-7ddd-8eee-0123456789a1'

  test('opening a report’s text carries nothing but its subject, the report', () => {
    const schema = auditDetailsSchema('problem_report_viewed')
    expect(schema.safeParse({}).success).toBe(true)
    expect(schema.safeParse({ message: 'No hot water' }).success).toBe(false)
    expect(auditSubjectTypeOf('problem_report_viewed')).toBe('problem_report')
    expect(isAuditSubjectId('problem_report', REPORT)).toBe(true)
    expect(isAuditSubjectId('problem_report', 'no hot water')).toBe(false)
  })

  test('resolving carries the category and whether a note was written, never the note', () => {
    const schema = auditDetailsSchema('problem_resolved')
    expect(
      schema.safeParse({ category: 'water', withNote: true }).success,
    ).toBe(true)
    expect(
      schema.safeParse({ category: 'Ivan says hi', withNote: false }).success,
    ).toBe(false)
    expect(
      schema.safeParse({
        category: 'water',
        withNote: true,
        note: 'Plumber came',
      }).success,
    ).toBe(false)
    expect(auditSubjectTypeOf('problem_resolved')).toBe('problem_report')
  })
})
