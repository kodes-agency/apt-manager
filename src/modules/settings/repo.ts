// Settings queries. Reads fall back to the default; writes validate, upsert and add an audit row in one transaction.
import { eq, inArray, sql } from 'drizzle-orm'
import type { AuditActor } from '#/modules/audit'
import { recordAudit } from '#/modules/audit/index.server'
import type { AuditDb } from '#/modules/audit/index.server'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { lockNamedXact } from '#/platform/db/lock-timeout'
import { readEnum } from '#/platform/db/read-enum'
import { logError } from '#/platform/log'
import { nextHouseRules } from './model/house-rules'
import type { HouseRulesContent } from './model/house-rules'
import {
  defaultFor,
  isNullableSetting,
  isSettingKey,
  parseSetting,
} from './model/keys'
import type { SettingIssues, SettingKey, SettingValue } from './model/keys'
import { setting } from './schema'

/** The Drizzle client or a transaction. */
export type SettingsDb = AuditDb

export type SettingError =
  | { readonly kind: 'unknown_key' }
  | { readonly kind: 'use_save_house_rules' }
  /** The house rules were saved again since the version the caller loaded: nothing was written. */
  | { readonly kind: 'changed_elsewhere' }
  | {
      readonly kind: 'invalid'
      readonly key: SettingKey
      /** Where the value went wrong (paths and Zod messages), never the value itself. */
      readonly issues: SettingIssues
    }

const HOUSE_RULES_KEY = 'checkin.house_rules' satisfies SettingKey
const AUDIT_SUBJECT_TYPE = 'setting'

/**
 * Turns a stored value into the key's value. A stored value that fails its schema means the database was edited by
 * hand or the schema changed. With a default we log the key name and use the default (the app keeps running); a key
 * the owner can clear (the emergency phone) reads back as null, because a throw there would fail the "Code not
 * working?" screen at the moment a guest is locked out. A key without a default that cannot be cleared (check-in
 * time, house rules) throws, because guessing there would show guests wrong rules or open codes at the wrong time.
 * The value itself is never logged.
 */
function readValue<TKey extends SettingKey>(
  key: TKey,
  stored: unknown,
  hasRow: boolean,
): SettingValue<TKey> {
  if (!hasRow) return defaultFor(key)
  const parsed = parseSetting(key, stored)
  if (parsed.ok) return parsed.value
  const fallback = defaultFor(key)
  if (fallback === null && !isNullableSetting(key)) {
    throw new Error(`Stored setting ${key} is invalid and has no default`)
  }
  logError('setting_invalid_stored_value', null, { key })
  return fallback
}

export async function getSetting<TKey extends SettingKey>(
  db: SettingsDb,
  key: TKey,
): Promise<SettingValue<TKey>> {
  const values = await getSettings(db, [key])
  return values[key]
}

export async function getSettings<const TKeys extends readonly SettingKey[]>(
  db: SettingsDb,
  keys: TKeys,
): Promise<{ readonly [TKeyOf in TKeys[number]]: SettingValue<TKeyOf> }> {
  const rows = await db
    .select()
    .from(setting)
    .where(inArray(setting.key, [...keys]))
  // The query asked for these keys only, so a key outside them means the query and the code drifted apart.
  const byKey = new Map(
    rows.map((row) => [readEnum(keys, row.key, 'setting.key'), row.value]),
  )
  const entries = keys.map((key) => [
    key,
    readValue(key, byKey.get(key), byKey.has(key)),
  ])
  // Each entry was read for its own key above; `Object.fromEntries` can only say "some value", so this is the one
  // place the result gets its per-key type.
  return Object.fromEntries(entries) as {
    readonly [TKeyOf in TKeys[number]]: SettingValue<TKeyOf>
  }
}

/**
 * Whether a value is stored for the key, without reading it: for a setup check that must not fail on a stored value
 * that no longer parses (the house rules have no default, so their read throws then).
 */
export async function hasSetting(
  db: SettingsDb,
  key: SettingKey,
): Promise<boolean> {
  const rows = await db
    .select({ key: setting.key })
    .from(setting)
    .where(eq(setting.key, key))
  return rows.length > 0
}

/** `null` clears the key: the row goes, and a read gives the default again (null for the keys that can be cleared). */
async function upsertWithAudit(
  db: SettingsDb,
  key: SettingKey,
  value: unknown,
  actor: AuditActor,
): Promise<void> {
  await db.transaction(async (tx) => {
    if (value === null) {
      await tx.delete(setting).where(eq(setting.key, key))
    } else {
      await tx
        .insert(setting)
        .values({ key, value })
        .onConflictDoUpdate({
          target: setting.key,
          set: { value, updatedAt: sql`now()` },
        })
    }
    // The key name only: values are never written to the audit log.
    await recordAudit(tx, {
      actor,
      action: 'settings_changed',
      subjectType: AUDIT_SUBJECT_TYPE,
      subjectId: key,
      details: { key },
    })
  })
}

/**
 * Validates and stores a value, with its audit row in the same transaction (pass a transaction to join a bigger
 * one). `null` clears a key whose schema accepts it (the emergency phone); for any other key null is invalid, so a
 * key without a default cannot be cleared once set, only changed.
 */
export async function setSetting(
  db: SettingsDb,
  key: string,
  value: unknown,
  actor: AuditActor,
): Promise<Result<void, SettingError>> {
  if (!isSettingKey(key)) return err({ kind: 'unknown_key' })
  if (key === HOUSE_RULES_KEY) return err({ kind: 'use_save_house_rules' })
  const parsed = parseSetting(key, value)
  if (!parsed.ok) return err({ kind: 'invalid', key, issues: parsed.error })
  await upsertWithAudit(db, key, parsed.value, actor)
  return ok(undefined)
}

/** What the caller loaded. A missing `expectedVersion` means no check; `null` means "no rules were saved yet". */
export interface SaveHouseRulesOptions {
  readonly expectedVersion?: number | null
}

/** Saves the house rules (the text and the rules shown as signs); the version goes up by one on every save
 *  (decision 89 keeps it as evidence). With `expectedVersion`, a save over rules saved again since is refused inside
 *  the same locked transaction, so a stale page can neither overwrite them nor raise the version guests accept. */
export async function saveHouseRules(
  db: SettingsDb,
  content: HouseRulesContent,
  actor: AuditActor,
  options: SaveHouseRulesOptions = {},
): Promise<Result<{ readonly version: number }, SettingError>> {
  const probe = parseSetting(HOUSE_RULES_KEY, { version: 1, ...content })
  if (!probe.ok) {
    return err({ kind: 'invalid', key: HOUSE_RULES_KEY, issues: probe.error })
  }
  return db.transaction(async (tx) => {
    // A lock on the key itself, not on the row: before the first save there is no row to lock, and two first saves
    // at once would both become version 1. The wait is bounded, so a save behind a stuck one fails instead of
    // hanging the owner's page; the lock is released when the transaction ends.
    await lockNamedXact(tx, HOUSE_RULES_KEY)
    const rows = await tx
      .select()
      .from(setting)
      .where(eq(setting.key, HOUSE_RULES_KEY))
    const current = readValue(HOUSE_RULES_KEY, rows[0]?.value, rows.length > 0)
    const { expectedVersion } = options
    if (
      expectedVersion !== undefined &&
      (current?.version ?? null) !== expectedVersion
    ) {
      return err({ kind: 'changed_elsewhere' } as const)
    }
    const next = nextHouseRules(current, content)
    await upsertWithAudit(tx, HOUSE_RULES_KEY, next, actor)
    return ok({ version: next.version })
  })
}
