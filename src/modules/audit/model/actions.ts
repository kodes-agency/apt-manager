// The audit action catalogue. Each action has a strict Zod schema for `details`: only row ids, closed codes, counts
// and calendar days fit. Names, ID fields, PINs, tokens, link URLs and report text have no field, and strict objects
// refuse any extra key, so they cannot be added by mistake. Every action also has exactly one subject type, and a row
// without its subject is refused: the subject is the only place "which stay?" can be. To add an action: one line in
// ACTIONS and one in ACTION_SUBJECTS. Every id is a row id from `newId` (a UUID v7), so a link token, an ЕГН or a
// name cannot ride along in an id field; every code is a member of a closed list (see code-lists.ts).
import { z } from 'zod'
import { ROW_ID_PATTERN } from '#/shared/ids'
import { isCalendarDay } from '#/shared/sofia-time'
import {
  ACCESS_POINT_FIELDS,
  ALERT_KINDS,
  APARTMENT_CODE_PATTERN,
  APARTMENT_FIELDS,
  AUDIT_INTEGRATIONS,
  AUDIT_SETTING_KEYS,
  ERASE_SCOPES,
  GRANT_REVOKE_REASONS,
  GUEST_FIELDS,
  GUIDE_FIELDS,
  LINK_REVOKE_REASONS,
  OVERRIDDEN_TIMES,
  PROBLEM_CATEGORIES,
  TEST_ALERT_OUTCOMES,
} from './code-lists'

export { ERASE_SCOPES } from './code-lists'

/** A row id as `newId` makes it. */
const id = z.string().regex(ROW_ID_PATTERN)
const count = z.number().int().min(0)
const apartmentCode = z.string().regex(APARTMENT_CODE_PATTERN)
const settingKey = z.enum(AUDIT_SETTING_KEYS)
const calendarDay = z.string().refine(isCalendarDay)
const testAlertOutcome = z.enum(TEST_ALERT_OUTCOMES)

/** A non-empty list of field names from one closed list, each at most once. */
function fieldList<const TFields extends readonly [string, ...string[]]>(
  fields: TFields,
) {
  return z
    .array(z.enum(fields))
    .min(1)
    .max(fields.length)
    .refine((list) => new Set(list).size === list.length)
}

const ACTIONS = {
  guest_data_viewed: z.strictObject({ guestCount: count.optional() }),
  guest_entered: z.strictObject({ guestId: id }),
  // Which fields changed, by name only; never the old or new value.
  guest_edited: z.strictObject({
    guestId: id,
    fields: fieldList(GUEST_FIELDS),
  }),
  esti_exported: z.strictObject({ batchId: id, rowCount: count }),
  esti_batch_reopened: z.strictObject({ batchId: id, rowCount: count }),
  esti_registered_by_hand: z.strictObject({ stayId: id }),
  esti_stay_confirmed_in_portal: z.strictObject({ guestCount: count }),
  esti_stay_confirmation_undone: z.strictObject({ guestCount: count }),
  esti_batch_marked_submitted: z.strictObject({ batchId: id, rowCount: count }),
  // An unassigned stay can be released too, and then has no apartment.
  access_released: z.strictObject({ apartmentCode: apartmentCode.optional() }),
  code_not_working_pressed: z.strictObject({ apartmentCode }),
  code_revoked: z.strictObject({
    grantId: id,
    reason: z.enum(GRANT_REVOKE_REASONS),
  }),
  door_code_renewed: z.strictObject({
    apartmentCode,
    newGrantId: id,
    oldGrantId: id.optional(),
  }),
  guest_data_erased: z.strictObject({
    scope: z.enum(ERASE_SCOPES),
    guestCount: count,
  }),
  link_replaced: z.strictObject({ linkId: id, previousLinkId: id }),
  settings_changed: z.strictObject({ key: settingKey }),
  check_in_completed: z.strictObject({
    // Older entries inferred the actor from the lead and lack this reference.
    checkInId: id.optional(),
    guestCount: count,
    houseRulesVersion: count.optional(),
  }),
  house_rules_accepted: z.strictObject({ version: count }),
  link_revoked: z.strictObject({
    linkId: id,
    reason: z.enum(LINK_REVOKE_REASONS),
  }),
  // Which of the two times the owner overrode; never the times themselves.
  stay_times_overridden: z.strictObject({
    fields: fieldList(OVERRIDDEN_TIMES),
  }),
  stay_marked_no_show: z.strictObject({}),
  stay_left_early: z.strictObject({ leftEarlyOn: calendarDay }),
  esti_batch_discarded: z.strictObject({ batchId: id, rowCount: count }),
  // One UPD or DEL row the owner entered in the ЕСТИ portal by hand; the subject is that registration row.
  esti_correction_done: z.strictObject({ stayId: id }),
  lockbox_code_shown: z.strictObject({ accessPointId: id }),
  // Edits to an access point or an apartment: the field names only, never the old or new value.
  access_point_changed: z.strictObject({
    accessPointId: id,
    fields: fieldList(ACCESS_POINT_FIELDS),
  }),
  apartment_changed: z.strictObject({
    apartmentId: id,
    fields: fieldList(APARTMENT_FIELDS),
  }),
  alert_acknowledged: z.strictObject({ alertId: id }),
  // The owner undid an earlier mark or override; the override clear names which times went back to the default.
  stay_no_show_cleared: z.strictObject({}),
  stay_left_early_cleared: z.strictObject({}),
  stay_times_override_cleared: z.strictObject({
    fields: fieldList(OVERRIDDEN_TIMES),
  }),
  link_resent: z.strictObject({ linkId: id }),
  // The owner asked for a failed door code to be tried again.
  code_retried: z.strictObject({ grantId: id }),
  // The owner sent a door code by hand after the chat send gave up; one row per grant.
  code_sent_by_hand: z.strictObject({ grantId: id }),
  // The owner resolved an event alert no check resolves: the kind only.
  alert_resolved: z.strictObject({ kind: z.enum(ALERT_KINDS) }),
  // Never record a subscription address, device keys or identifying browser information.
  owner_push_changed: z.strictObject({
    change: z.enum(['enabled', 'updated', 'removed', 'expired']),
  }),
  owner_push_test: z.strictObject({
    result: z.enum(['sent', 'retry', 'gone']),
  }),
  // The owner stored (or cleared) the id ЕСТИ shows for a reported row; never the id itself.
  esti_registration_id_set: z.strictObject({}),
  // The owner looked at a stored lockbox code in settings; never the code.
  lockbox_code_revealed: z.strictObject({}),
  // The owner opened the ready door-code message of a stay (it holds the PIN); never the PIN.
  code_message_viewed: z.strictObject({}),
  // The owner sent a test alert (go-live gate 6): what happened on each channel, never the message or a vendor error.
  test_alert_sent: z.strictObject({
    telegram: testAlertOutcome,
    email: testAlertOutcome,
  }),
  // The guidebook: the guide's row id; an edit names the changed fields only, never a title or a block's text.
  guide_created: z.strictObject({ guideId: id }),
  guide_changed: z.strictObject({
    guideId: id,
    fields: fieldList(GUIDE_FIELDS),
  }),
  guide_published: z.strictObject({ guideId: id }),
  guide_unpublished: z.strictObject({ guideId: id }),
  guide_deleted: z.strictObject({ guideId: id }),
  // Problem reports: the subject is the report. Opening its text carries nothing more; resolving names the
  // category and whether the owner wrote a note, never the guest's text or the note.
  problem_report_viewed: z.strictObject({}),
  problem_resolved: z.strictObject({
    category: z.enum(PROBLEM_CATEGORIES),
    withNote: z.boolean(),
  }),
} as const

/** Who did it. schema.ts builds the actor CHECK from this list. */
export const AUDIT_ACTORS = ['owner', 'guest', 'system'] as const
export type AuditActor = (typeof AUDIT_ACTORS)[number]

export type AuditAction = keyof typeof ACTIONS
export type AuditDetails<TAction extends AuditAction> = z.infer<
  (typeof ACTIONS)[TAction]
>

export const AUDIT_ACTIONS: readonly AuditAction[] =
  Object.keys(ACTIONS).filter(isAuditAction)

export function auditDetailsSchema<TAction extends AuditAction>(
  action: TAction,
): (typeof ACTIONS)[TAction] {
  return ACTIONS[action]
}

/** What an audit row can be about. The subject id is a row id, or a setting key for `setting`. */
export const AUDIT_SUBJECT_TYPES = [
  'stay',
  'guest',
  'guest_link',
  'access_grant',
  'access_point',
  'apartment',
  'esti_batch',
  'registration',
  'alert',
  'setting',
  // An outside service as a whole; the subject id is a fixed name (AUDIT_INTEGRATIONS).
  'integration',
  'guide',
  'problem_report',
] as const
export type AuditSubjectType = (typeof AUDIT_SUBJECT_TYPES)[number]

/**
 * The one subject type each action is about. No action is global: even a settings change is about a `setting` (its
 * key), and a job that erases data writes one row per stay.
 */
const ACTION_SUBJECTS = {
  guest_data_viewed: 'stay',
  guest_entered: 'guest',
  guest_edited: 'guest',
  esti_exported: 'esti_batch',
  esti_batch_marked_submitted: 'esti_batch',
  esti_batch_reopened: 'esti_batch',
  esti_registered_by_hand: 'registration',
  esti_stay_confirmed_in_portal: 'stay',
  esti_stay_confirmation_undone: 'stay',
  access_released: 'stay',
  code_not_working_pressed: 'stay',
  code_revoked: 'access_grant',
  door_code_renewed: 'stay',
  guest_data_erased: 'stay',
  link_replaced: 'guest_link',
  settings_changed: 'setting',
  check_in_completed: 'stay',
  house_rules_accepted: 'stay',
  link_revoked: 'guest_link',
  stay_times_overridden: 'stay',
  stay_marked_no_show: 'stay',
  stay_left_early: 'stay',
  esti_batch_discarded: 'esti_batch',
  esti_correction_done: 'registration',
  lockbox_code_shown: 'stay',
  access_point_changed: 'access_point',
  apartment_changed: 'apartment',
  alert_acknowledged: 'alert',
  stay_no_show_cleared: 'stay',
  stay_left_early_cleared: 'stay',
  stay_times_override_cleared: 'stay',
  link_resent: 'guest_link',
  code_retried: 'stay',
  code_sent_by_hand: 'stay',
  alert_resolved: 'alert',
  esti_registration_id_set: 'registration',
  lockbox_code_revealed: 'access_point',
  code_message_viewed: 'stay',
  test_alert_sent: 'integration',
  owner_push_changed: 'integration',
  owner_push_test: 'integration',
  guide_created: 'guide',
  guide_changed: 'guide',
  guide_published: 'guide',
  guide_unpublished: 'guide',
  guide_deleted: 'guide',
  problem_report_viewed: 'problem_report',
  problem_resolved: 'problem_report',
} as const satisfies Record<AuditAction, AuditSubjectType>

/** The subject type an action's rows must carry. */
export type SubjectTypeOf<TAction extends AuditAction> =
  (typeof ACTION_SUBJECTS)[TAction]

export function auditSubjectTypeOf(action: AuditAction): AuditSubjectType {
  return ACTION_SUBJECTS[action]
}

export function isAuditSubjectType(value: string): value is AuditSubjectType {
  return (AUDIT_SUBJECT_TYPES as readonly string[]).includes(value)
}

/**
 * Whether a subject id is allowed for its type: a setting key for `setting`, a fixed name for `integration`, a row id
 * for the rest.
 */
export function isAuditSubjectId(
  type: AuditSubjectType,
  value: string,
): boolean {
  if (type === 'setting') return settingKey.safeParse(value).success
  if (type === 'integration')
    return (AUDIT_INTEGRATIONS as readonly string[]).includes(value)
  return id.safeParse(value).success
}

export function isAuditAction(value: string): value is AuditAction {
  return Object.hasOwn(ACTIONS, value)
}
