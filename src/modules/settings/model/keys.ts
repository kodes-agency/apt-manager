// Every settings key with its Zod schema and default (docs/data-model.md, "Settings keys": the single place for
// defaults). A key whose default is `null` has none: the owner must set it, and `null` from a read means "not set".
import { z } from 'zod'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { isCalendarDay, isWallTime } from '#/shared/sofia-time'
import { ruleHighlights } from './rule-highlights'

const MAX_RULES_LENGTH = 20_000
// Upper bounds: an owner-only form, so these catch typos and keep date arithmetic finite, not abuse.
const MAX_BEDS24_ID = 9_999_999_999 // ten digits, as the alerts module's stored room ids
const MAX_ROOM_IDS = 20
const MAX_HOURS = 24 * 30
const MAX_MINUTES = 24 * 60
const MAX_ATTEMPTS = 20
const MAX_LINK_GRACE_DAYS = 30
const MAX_RETENTION_DAYS = 3650

const beds24Id = z.number().int().min(1).max(MAX_BEDS24_ID)
const hours = z.number().int().min(0).max(MAX_HOURS)
const minutes = z.number().int().min(0).max(MAX_MINUTES)
const retentionDays = z.number().int().min(1).max(MAX_RETENTION_DAYS)
/** Wall-clock time in Sofia, 24-hour `HH:MM`. */
const time = z.string().refine(isWallTime)
/** A real calendar day `YYYY-MM-DD` (rejects 2026-02-30), or empty for "none". */
const dayOrEmpty = z.union([z.literal(''), z.string().refine(isCalendarDay)])
const PHONE_DIGITS_MIN = 6
const PHONE_DIGITS_MAX = 15 // E.164
/** A phone number as the owner types it: optional +, digits, spaces, brackets and dashes; 6 to 15 digits. */
const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 ()-]{4,22}[0-9]$/)
  .refine((value) => {
    const digits = value.replace(/\D/g, '').length
    return digits >= PHONE_DIGITS_MIN && digits <= PHONE_DIGITS_MAX
  })
/** House-rules text in one language: not blank (spaces only), kept exactly as typed. */
const rulesText = z
  .string()
  .max(MAX_RULES_LENGTH)
  .refine((value) => value.trim().length > 0)
const bilingualText = z.strictObject({ en: rulesText, bg: rulesText })

const PIN_LENGTH_MIN = 6 // the SwitchBot API allows 6-12 digits
const PIN_LENGTH_MAX = 12
// Decision 84: the alert repeat interval is 10 to 15 minutes.
const REPEAT_MINUTES_MIN = 10
const REPEAT_MINUTES_MAX = 15
// A whole percentage: below 5 the alert comes too late to change batteries, above 50 it would fire for months.
const BATTERY_LOW_PERCENT_MIN = 5
const BATTERY_LOW_PERCENT_MAX = 50

// The default keeps the default's own type, so the type system knows which keys can read back as `null`.
function define<
  TSchema extends z.ZodType,
  TDefault extends z.output<TSchema> | null,
>(
  schema: TSchema,
  defaultValue: TDefault,
): { readonly schema: TSchema; readonly default: TDefault } {
  return { schema, default: defaultValue }
}

// Hours and minutes: hours may be 0 (no lead time), grace minutes must be at least 1 or a job would never wait.
// Attempts at least 1, because 0 would never try to delete a code. Retention of identity data, problems and the
// link grace: at least 1 day where 0 would erase at once; `retention.cancelled_grace_days` may be 0 on purpose (a
// cancelled stay's data goes at the next purge).
const RAW_DEFINITIONS = {
  'beds24.property_id': define(beds24Id, 369898),
  'beds24.virtual_room_ids': define(
    z.array(beds24Id).max(MAX_ROOM_IDS),
    [761531],
  ),
  'stay.check_in_time': define(time, null),
  'stay.check_out_time': define(time, null),
  'access.lead_hours': define(hours, 48),
  'access.alert_hours': define(hours, 24),
  'access.late_alert_minutes': define(minutes, 15),
  'access.protect_hours': define(hours, 48),
  'access.delete_attempts': define(
    z.number().int().min(1).max(MAX_ATTEMPTS),
    3,
  ),
  'access.pin_length': define(
    z.number().int().min(PIN_LENGTH_MIN).max(PIN_LENGTH_MAX),
    6,
  ),
  // A keypad or lock battery at or below this percentage before an arrival raises `battery_low` (daily checks).
  'access.battery_low_percent': define(
    z.number().int().min(BATTERY_LOW_PERCENT_MIN).max(BATTERY_LOW_PERCENT_MAX),
    20,
  ),
  'alerts.repeat_minutes': define(
    z.number().int().min(REPEAT_MINUTES_MIN).max(REPEAT_MINUTES_MAX),
    10,
  ),
  'alerts.late_booking_delay_minutes': define(minutes, 60),
  'alerts.link_failure_urgent_hours': define(hours, 72),
  'jobs.monitor_grace_minutes': define(
    z.number().int().min(1).max(MAX_MINUTES),
    20,
  ),
  'alerts.link_unopened_hours': define(hours, 48),
  'alerts.checkin_missing_hours': define(hours, 24),
  'alerts.checkin_missing_urgent_hours': define(hours, 3),
  'links.grace_days': define(
    z.number().int().min(0).max(MAX_LINK_GRACE_DAYS),
    1,
  ),
  // Empty means "write no guest links" (the shadow week), so it is a real value, not "unset".
  'links.cutover_on': define(dayOrEmpty, ''),
  'esti.reminder_time': define(time, '20:00'),
  'esti.corrections_in_csv': define(z.boolean(), false),
  // Two calendar years from check-out (decision 88) are 730 or 731 days, and the nightly purge runs early in the day,
  // so 732 keeps every stay's data through the anniversary of its check-out, across a 29 February too. The minimum
  // stays 1: the accountant may still change the period, and a stored 730 stays valid.
  'retention.id_days': define(retentionDays, 732),
  'retention.cancelled_grace_days': define(
    z.number().int().min(0).max(MAX_RETENTION_DAYS),
    7,
  ),
  'retention.problem_days': define(retentionDays, 90),
  'checkin.scan_enabled': define(z.boolean(), true),
  // Deliberate pauses the owner sets (decision 152), beside the environment switches DOOR_CODES and GUEST_MESSAGES:
  // either one pauses. Off by default, so a missing or unreadable value never stops an automation.
  'automation.door_codes_paused': define(z.boolean(), false),
  'automation.guest_messages_paused': define(z.boolean(), false),
  // The night contact shown on the "Code not working?" screen; the owner sets it (decision 80) and can clear it
  // (null), so a number that is no longer answered never stays on the guest's screen.
  'contact.emergency_phone': define(phone.nullable(), null),
  'checkin.house_rules': define(
    z.strictObject({
      version: z.number().int().min(1),
      text: bilingualText,
      // Rules saved before the signs existed have none.
      highlights: ruleHighlights.default([]),
    }),
    null,
  ),
} as const

type RawDefinitions = typeof RAW_DEFINITIONS
export type SettingKey = keyof RawDefinitions

/** What a parse of this key gives: the output of its own schema. */
type Parsed = {
  readonly [TKey in SettingKey]: z.output<RawDefinitions[TKey]['schema']>
}
/** `null` for the keys whose default is `null` (not set), `never` for the rest. */
type NullWhenUnset = {
  readonly [TKey in SettingKey]: RawDefinitions[TKey]['default'] extends null
    ? null
    : never
}

/** What a read returns: the stored value or the default; `null` only for keys that have no default. */
export type SettingValue<TKey extends SettingKey> =
  Parsed[TKey] | NullWhenUnset[TKey]

interface Definition<TKey extends SettingKey> {
  readonly schema: z.ZodType<Parsed[TKey]>
  readonly default: SettingValue<TKey>
}

// Assigning the table to this mapped type (no cast) is what ties every key to its own schema output and default.
// With it a generic key can index the table and still get its own value type back.
const DEFINITIONS: { readonly [TKey in SettingKey]: Definition<TKey> } =
  RAW_DEFINITIONS

export function isSettingKey(value: string): value is SettingKey {
  return Object.hasOwn(DEFINITIONS, value)
}

export const SETTING_KEYS: readonly SettingKey[] =
  Object.keys(DEFINITIONS).filter(isSettingKey)

export function settingSchema<TKey extends SettingKey>(
  key: TKey,
): z.ZodType<Parsed[TKey]> {
  return DEFINITIONS[key].schema
}

export function defaultFor<TKey extends SettingKey>(
  key: TKey,
): SettingValue<TKey> {
  return DEFINITIONS[key].default
}

/** Whether the owner may clear this key with `null` (its schema accepts null: today the emergency phone). */
export function isNullableSetting(key: SettingKey): boolean {
  return DEFINITIONS[key].schema.safeParse(null).success
}

/** Where a value went wrong (paths and Zod messages), never the value itself. */
export type SettingIssues = readonly string[]

/** Checks a value against the key's own schema. The error lists where it went wrong, never the value. */
export function parseSetting<TKey extends SettingKey>(
  key: TKey,
  value: unknown,
): Result<SettingValue<TKey>, SettingIssues> {
  const parsed = settingSchema(key).safeParse(value)
  if (!parsed.success) {
    return err(
      parsed.error.issues.map(
        (i) => `${i.path.join('.') || '(value)'}: ${i.message}`,
      ),
    )
  }
  return ok(parsed.data)
}
