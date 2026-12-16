// Small plain facts in `integration_state` (platform table, one row per key) that the flows and adapters keep between
// runs: the SwitchBot call count of the day, the time of the last daily keypad cleanup, the chat send attempts per
// grant, the deletes of a grant's same-name keypad copies, the pull cursor and each job's last success. Values are
// plain JSON, never a secret (secrets go in `value_enc` through their own stores). Every key is listed in keys.ts;
// each function here refuses one that is not, before it touches the database.
import { and, eq, like, notInArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { AppDb } from '#/platform/db/client'
import { integrationState } from '#/platform/db/schema'
import { logError } from '#/platform/log'
import { assertStateKey, assertStateKeyPrefix } from './keys'
import type { StateKey, StateKeyPrefix } from './keys'

/** `{ day: 'YYYY-MM-DD' (UTC), calls }`: SwitchBot calls made that day (architecture 7.3 step 7). */
export const SWITCHBOT_CALLS_KEY = 'switchbot.calls'

export interface SwitchBotCalls {
  /** UTC day, YYYY-MM-DD. */
  readonly day: string
  readonly calls: number
}
/** `{ at: ISO instant }`: the last daily cleanup of expired and orphan codes (at most once per Sofia day). */
export const ACCESS_CLEANUP_KEY = 'access.daily_cleanup_at'

/** A stored value: found, missing, or there but not of the expected shape. */
export type StateEntry<T> =
  | { readonly kind: 'found'; readonly value: T }
  | { readonly kind: 'missing' }
  | { readonly kind: 'unreadable' }

/** Callers encrypt using the state key as the field cipher's row id. Lock only inside a transaction. */
export async function readEncryptedState(
  db: AppDb,
  key: StateKey,
  lock = false,
) {
  assertStateKey(key)
  const query = db
    .select({ encrypted: integrationState.valueEnc })
    .from(integrationState)
    .where(eq(integrationState.key, key))
  const found = (await (lock ? query.for('update') : query)).at(0)
  return found?.encrypted ?? null
}

export async function writeEncryptedState(
  db: AppDb,
  key: StateKey,
  valueEnc: string,
  mode: 'insert' | 'update',
) {
  assertStateKey(key)
  if (mode === 'insert') {
    await db
      .insert(integrationState)
      .values({ key, valueEnc })
      .onConflictDoNothing()
    return
  }
  await db
    .update(integrationState)
    .set({ valueEnc })
    .where(eq(integrationState.key, key))
}

/** The stored value under `key`, telling a missing value from one of the wrong shape (logged by key only). */
export async function readStateEntry<T>(
  db: AppDb,
  key: StateKey,
  schema: z.ZodType<T>,
): Promise<StateEntry<T>> {
  assertStateKey(key)
  const rows = await db
    .select({ value: integrationState.value })
    .from(integrationState)
    .where(eq(integrationState.key, key))
  const row = rows.at(0)
  if (row === undefined || row.value === null) return { kind: 'missing' }
  const parsed = schema.safeParse(row.value)
  if (parsed.success) return { kind: 'found', value: parsed.data }
  logError('integration_state_unreadable', null, { key })
  return { kind: 'unreadable' }
}

/** The stored value under `key`, or null when missing or not of the expected shape (logged by key only). */
export async function readStateValue<T>(
  db: AppDb,
  key: StateKey,
  schema: z.ZodType<T>,
): Promise<T | null> {
  const entry = await readStateEntry(db, key, schema)
  return entry.kind === 'found' ? entry.value : null
}

/** Every readable value whose key starts with `prefix`, by key (a value of the wrong shape is logged and left out). */
export async function readStateValuesWithPrefix<T>(
  db: AppDb,
  prefix: StateKeyPrefix,
  schema: z.ZodType<T>,
): Promise<ReadonlyMap<string, T>> {
  assertStateKeyPrefix(prefix)
  const rows = await db
    .select({ key: integrationState.key, value: integrationState.value })
    .from(integrationState)
    .where(like(integrationState.key, `${prefix}%`))
  return new Map(
    rows.flatMap((row) => {
      const parsed = schema.safeParse(row.value)
      if (parsed.success) return [[row.key, parsed.data] as const]
      logError('integration_state_unreadable', null, { key: row.key })
      return []
    }),
  )
}

/** Stores a plain JSON value under `key`, replacing the old one. */
export async function writeStateValue(
  db: AppDb,
  key: StateKey,
  value: Readonly<Record<string, string | number>>,
): Promise<void> {
  assertStateKey(key)
  await db.insert(integrationState).values({ key, value }).onConflictDoUpdate({
    target: integrationState.key,
    set: { value },
  })
}

/**
 * Adds one run's SwitchBot calls to the stored count of `day`, in one atomic upsert: added when the stored day is the
 * same, started again when it is not (a new UTC day, or a value of the wrong shape). Every process and adapter adds
 * its own deltas, so a restart or two containers at once never overwrite each other. Returns the stored total.
 */
export async function addSwitchBotCalls(
  db: AppDb,
  day: string,
  delta: number,
): Promise<SwitchBotCalls> {
  const stored = integrationState.value
  const rows = await db
    .insert(integrationState)
    .values({ key: SWITCHBOT_CALLS_KEY, value: { day, calls: delta } })
    .onConflictDoUpdate({
      target: integrationState.key,
      set: {
        value: sql`jsonb_build_object('day', ${day}::text, 'calls',
          case when ${stored}->>'day' = ${day}::text and jsonb_typeof(${stored}->'calls') = 'number'
            then (${stored}->>'calls')::numeric::bigint + ${delta}::bigint
            else ${delta}::bigint end)`,
      },
    })
    .returning({ value: integrationState.value })
  const value: unknown = rows.at(0)?.value
  const calls =
    typeof value === 'object' && value !== null && 'calls' in value
      ? Number(value.calls)
      : delta
  return { day, calls }
}

/** Removes the values under `prefix` whose key is not in `keep` (state no longer needed). Returns how many. */
export async function deleteStateValuesExcept(
  db: AppDb,
  prefix: StateKeyPrefix,
  keep: readonly StateKey[],
): Promise<number> {
  assertStateKeyPrefix(prefix)
  const rows = await db
    .delete(integrationState)
    .where(
      and(
        like(integrationState.key, `${prefix}%`),
        keep.length > 0
          ? notInArray(integrationState.key, [...keep])
          : undefined,
      ),
    )
    .returning({ key: integrationState.key })
  return rows.length
}

/** Removes the value under `key`, if any. */
export async function deleteStateValue(
  db: AppDb,
  key: StateKey,
): Promise<void> {
  assertStateKey(key)
  await db.delete(integrationState).where(eq(integrationState.key, key))
}
