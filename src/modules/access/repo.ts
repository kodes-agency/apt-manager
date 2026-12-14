// Access queries: access points, door-code grants and the few writes the flows make on them (architecture 7.3).
// Every `pin_enc` and `static_code_enc` goes through the field cipher with the row id as the AAD, so a value copied
// to another row does not decrypt. A PIN leaves this file only inside the model's `Grant`. Writes of the reconciler
// are meant to run in ONE caller transaction: functions take the Drizzle client or a transaction as the first
// argument. A write that can hit a unique index runs in a savepoint, so a conflict comes back as a typed error and
// the caller's transaction stays usable. Nothing here logs a PIN or a vendor reply.
import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
} from 'drizzle-orm'
import { z } from 'zod'
import {
  decryptJson,
  encryptJson,
  FieldDecryptionError,
} from '#/platform/crypto/field-encryption'
import type {
  FieldCipher,
  FieldLocation,
} from '#/platform/crypto/field-encryption'
import { enumOrNull, readEnum, readEnumOrNull } from '#/platform/db/read-enum'
import { logError } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import type { AuditDb } from '#/modules/audit/index.server'
import { applyGrantEvent } from './model/grant-state'
import type {
  GrantEvent,
  GrantRules,
  TransitionError,
} from './model/grant-state'
import type { DiffAction } from './model/diff'
import { PIN_MAX_LENGTH, PIN_MIN_LENGTH } from './model/pin'
import type { NewGrant } from './model/plan-grant'
import type { AccessPointLabel } from './model/label'
import type { AccessPoint, Grant, GrantStatus } from './model/types'
import { PROVIDER_ERROR_KINDS } from './provider'
import type { ProviderErrorKind } from './provider'
import {
  ACCESS_GRANT_LIVE_STATUSES,
  ACCESS_GRANT_REVOKE_REASONS,
  ACCESS_GRANT_STATUSES,
  ACCESS_POINT_KINDS,
  ACCESS_POINT_METHODS,
  ACCESS_POINT_ROLES,
  ACCESS_POINT_SHOW_FROM,
} from './model/code-lists'
import { accessGrant, accessPoint } from './schema'

/** The Drizzle client or a transaction. */
export type AccessDb = AuditDb

/** Grants that ended less than this long ago are still loaded for the reconciler (their PIN is cleared after 7 days). */
export const RECENT_GRANT_DAYS = 7

const MS_PER_DAY = 86_400_000
const UNIQUE_VIOLATION = '23505'
const KEY_NAME_CONSTRAINT = 'access_grant_provider_key_name_unique'
const GRANT_TABLE = 'access_grant'
const POINT_TABLE = 'access_point'

const pinSchema = z
  .string()
  .regex(/^\d+$/)
  .min(PIN_MIN_LENGTH)
  .max(PIN_MAX_LENGTH)
const staticCodeSchema = z.string().min(1)
const instructionsSchema = z.object({ en: z.string(), bg: z.string() })
const labelSchema = z.object({ en: z.string(), bg: z.string() })

/** Statuses the reconciler still has work for, whatever the end time. */
const OPEN_STATUSES: readonly GrantStatus[] = [
  ...ACCESS_GRANT_LIVE_STATUSES,
  'revoking',
  'revoke_unverified',
]
/** Statuses whose PIN may still be on a keypad (same list as `takenPinsOn`). */
const PIN_HOLDING_STATUSES: readonly GrantStatus[] = [
  ...OPEN_STATUSES,
  'failed',
]

// ---------------------------------------------------------------------------------------------------------------
// Reading rows into the model

/** Only a provider error kind is ever stored or returned as `lastError`; anything else becomes 'unknown'. */
function errorKindOf(value: string | null): ProviderErrorKind | null {
  if (value === null) return null
  return enumOrNull(PROVIDER_ERROR_KINDS, value) ?? 'unknown'
}

function pinLocation(id: string): FieldLocation {
  return { table: GRANT_TABLE, column: 'pin_enc', rowId: id }
}

function readPin(cipher: FieldCipher, row: GrantRow): string | null {
  if (row.pinEnc === null) return null
  try {
    return decryptJson(cipher, pinLocation(row.id), pinSchema, row.pinEnc)
  } catch (error) {
    if (!(error instanceof FieldDecryptionError)) throw error
    logError('access_pin_unreadable', error, { grantId: row.id })
    return null
  }
}

type GrantRow = typeof accessGrant.$inferSelect
type PointRow = typeof accessPoint.$inferSelect
interface JoinedGrant {
  readonly grant: GrantRow
  readonly deviceId: string | null
}

function grantFromRow(
  row: GrantRow,
  deviceId: string,
  pin: string | null,
): Grant {
  return {
    id: row.id,
    stayId: row.stayId,
    accessPointId: row.accessPointId,
    apartmentId: row.apartmentId,
    deviceId,
    replacesGrantId: row.replacesGrantId,
    providerKeyName: row.providerKeyName,
    pin,
    status: readEnum(ACCESS_GRANT_STATUSES, row.status, 'access_grant.status'),
    revokeHeld: row.revokeHeld,
    attempts: row.attempts,
    deleteAttempts: row.deleteAttempts,
    lastAttemptAt: row.lastAttemptAt,
    lastError: errorKindOf(row.lastError),
    confirmedAt: row.confirmedAt,
    providerKeyId: row.providerKeyId,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    firstShownAt: row.firstShownAt,
    revokeReason: readEnumOrNull(
      ACCESS_GRANT_REVOKE_REASONS,
      row.revokeReason,
      'access_grant.revoke_reason',
    ),
    revokedAt: row.revokedAt,
    chatSentAt: row.chatSentAt,
    createdAt: row.createdAt,
  }
}

function pointFromRow(row: PointRow): AccessPoint {
  return {
    id: row.id,
    apartmentId: row.apartmentId,
    kind: readEnum(ACCESS_POINT_KINDS, row.kind, 'access_point.kind'),
    method: readEnum(ACCESS_POINT_METHODS, row.method, 'access_point.method'),
    providerDeviceId: row.providerDeviceId,
    role: readEnum(ACCESS_POINT_ROLES, row.role, 'access_point.role'),
    showFrom: readEnum(
      ACCESS_POINT_SHOW_FROM,
      row.showFrom,
      'access_point.show_from',
    ),
    active: row.active,
    sortOrder: row.sortOrder,
  }
}

async function selectGrants(
  db: AccessDb,
  cipher: FieldCipher,
  where: ReturnType<typeof and>,
): Promise<readonly Grant[]> {
  const rows: readonly JoinedGrant[] = await db
    .select({ grant: accessGrant, deviceId: accessPoint.providerDeviceId })
    .from(accessGrant)
    .innerJoin(accessPoint, eq(accessGrant.accessPointId, accessPoint.id))
    .where(where)
    .orderBy(asc(accessGrant.createdAt), asc(accessGrant.id))
  return rows.flatMap(({ grant, deviceId }): Grant[] => {
    if (deviceId === null) {
      logError('access_grant_point_without_device', null, { grantId: grant.id })
      return []
    }
    return [grantFromRow(grant, deviceId, readPin(cipher, grant))]
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Reads

/**
 * Access points in display order, inactive ones included (grants may still point at them). With `apartmentId`:
 * only that apartment's points and the shared ones; with null: the shared ones.
 */
export async function listAccessPoints(
  db: AccessDb,
  options: { readonly apartmentId?: string | null } = {},
): Promise<readonly AccessPoint[]> {
  const { apartmentId } = options
  const where =
    apartmentId === undefined
      ? undefined
      : or(
          isNull(accessPoint.apartmentId),
          apartmentId === null
            ? undefined
            : eq(accessPoint.apartmentId, apartmentId),
        )
  const rows = await db
    .select()
    .from(accessPoint)
    .where(where)
    .orderBy(asc(accessPoint.sortOrder), asc(accessPoint.id))
  return rows.map(pointFromRow)
}

/** A point's name and apartment, for the owner's stay page (a moved stay's old door too; nothing decrypted). */
export interface AccessPointName {
  readonly id: string
  readonly name: string
  readonly apartmentId: string | null
}

/** The names of the points with these ids, active or not; unknown ids are left out. */
export async function listPointNamesByIds(
  db: AccessDb,
  ids: readonly string[],
): Promise<ReadonlyMap<string, AccessPointName>> {
  if (ids.length === 0) return new Map()
  const rows = await db
    .select({
      id: accessPoint.id,
      name: accessPoint.name,
      apartmentId: accessPoint.apartmentId,
    })
    .from(accessPoint)
    .where(inArray(accessPoint.id, [...ids]))
  return new Map(rows.map((row) => [row.id, row]))
}

export interface ReconcilerGrantsQuery {
  readonly now: Date
  /** The stays the diff looks at: all their grants load, so key names are never reused (any status). */
  readonly stayIds?: readonly string[]
}

/**
 * Everything the reconciler and the daily cleanup must see: every grant that is open (planned, creating, confirmed,
 * held, revoking, revoke_unverified) or ended within `RECENT_GRANT_DAYS`, plus all other grants of the stays those
 * belong to and of `stayIds`. PINs decrypted; a PIN that cannot be read is null.
 */
export async function loadReconcilerGrants(
  db: AccessDb,
  cipher: FieldCipher,
  query: ReconcilerGrantsQuery,
): Promise<readonly Grant[]> {
  const cutoff = new Date(query.now.getTime() - RECENT_GRANT_DAYS * MS_PER_DAY)
  const wanted = or(
    inArray(accessGrant.status, [...OPEN_STATUSES]),
    gte(accessGrant.endsAt, cutoff),
  )
  const ofThoseStays = db
    .select({ stayId: accessGrant.stayId })
    .from(accessGrant)
    .where(wanted)
  const stayIds = query.stayIds ?? []
  return selectGrants(
    db,
    cipher,
    and(
      or(
        wanted,
        inArray(accessGrant.stayId, ofThoseStays),
        stayIds.length > 0
          ? inArray(accessGrant.stayId, [...stayIds])
          : undefined,
      ),
    ),
  )
}

/** Every grant of one stay, any status (guest page, owner retry, "Revoke now"). */
export function loadGrantsForStay(
  db: AccessDb,
  cipher: FieldCipher,
  stayId: string,
): Promise<readonly Grant[]> {
  return selectGrants(db, cipher, eq(accessGrant.stayId, stayId))
}

/** The ids of every grant of one stay, any status; no PIN is read (owner "sent by hand"). */
export async function listGrantIdsForStay(
  db: AccessDb,
  stayId: string,
): Promise<readonly string[]> {
  const rows = await db
    .select({ id: accessGrant.id })
    .from(accessGrant)
    .where(eq(accessGrant.stayId, stayId))
    .orderBy(asc(accessGrant.createdAt), asc(accessGrant.id))
  return rows.map((r) => r.id)
}

/**
 * What `planNewDoorCode` needs: every grant of the stay, plus every grant whose PIN may be on a keypad the stay's grants
 * use (for the "unique on that keypad" rule).
 */
export async function loadGrantsForNewCode(
  db: AccessDb,
  cipher: FieldCipher,
  stayId: string,
): Promise<readonly Grant[]> {
  const ofStay = await loadGrantsForStay(db, cipher, stayId)
  const deviceIds = [...new Set(ofStay.map((g) => g.deviceId))]
  if (deviceIds.length === 0) return ofStay
  const onKeypads = await selectGrants(
    db,
    cipher,
    and(
      inArray(accessPoint.providerDeviceId, deviceIds),
      inArray(accessGrant.status, [...PIN_HOLDING_STATUSES]),
    ),
  )
  const seen = new Set(ofStay.map((g) => g.id))
  return [...ofStay, ...onKeypads.filter((g) => !seen.has(g.id))]
}

/** Statuses of a code that was sent to a keypad and is not known to be gone. */
const SENT_STATUSES: readonly GrantStatus[] = [
  'creating',
  'confirmed',
  'revoking',
]

export interface UnendedSentGrant {
  readonly stayId: string
  readonly status: GrantStatus
}

/**
 * Codes sent to a keypad whose window has not ended (no PIN read): what may still open a door. The door-code pause
 * reminder uses it to find codes waiting to be removed while nothing removes them.
 */
export async function listUnendedSentGrants(
  db: AccessDb,
  now: Date,
): Promise<readonly UnendedSentGrant[]> {
  const rows = await db
    .select({ stayId: accessGrant.stayId, status: accessGrant.status })
    .from(accessGrant)
    .where(
      and(
        inArray(accessGrant.status, [...SENT_STATUSES]),
        gt(accessGrant.endsAt, now),
      ),
    )
    .orderBy(asc(accessGrant.createdAt), asc(accessGrant.id))
  return rows.map((r) => ({
    stayId: r.stayId,
    status: readEnum(ACCESS_GRANT_STATUSES, r.status, 'access_grant.status'),
  }))
}

/** True when the stay has a live (planned, creating or confirmed), not held grant on this access point. */
export async function hasLiveGrant(
  db: AccessDb,
  stayId: string,
  accessPointId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: accessGrant.id })
    .from(accessGrant)
    .where(
      and(
        eq(accessGrant.stayId, stayId),
        eq(accessGrant.accessPointId, accessPointId),
        inArray(accessGrant.status, [...ACCESS_GRANT_LIVE_STATUSES]),
        eq(accessGrant.revokeHeld, false),
      ),
    )
    .limit(1)
  return rows.length > 0
}

export interface GuestAccessData {
  readonly accessPoints: readonly AccessPoint[]
  readonly grants: readonly Grant[]
}

/** The guest access page's input for `guestAccessView`: the apartment's and shared points, and the stay's grants. */
export async function loadGuestAccessData(
  db: AccessDb,
  cipher: FieldCipher,
  stay: { readonly id: string; readonly apartmentId: string | null },
): Promise<GuestAccessData> {
  const [accessPoints, grants] = await Promise.all([
    listAccessPoints(db, { apartmentId: stay.apartmentId }),
    loadGrantsForStay(db, cipher, stay.id),
  ])
  return { accessPoints, grants }
}

export interface AccessPointContent {
  readonly name: string
  /** The name in both languages; null = `name` on every page (accessPointTitle). */
  readonly label: AccessPointLabel | null
  /** The lockbox or other static code, decrypted. */
  readonly staticCode: string | null
  readonly instructions: { readonly en: string; readonly bg: string } | null
  /** The guide that explains this way in, if the owner linked one (the guest sees it only when it is visible). */
  readonly guideId: string | null
}

function readStaticCode(cipher: FieldCipher, row: PointRow): string | null {
  if (row.staticCodeEnc === null) return null
  const where = { table: POINT_TABLE, column: 'static_code_enc', rowId: row.id }
  try {
    return decryptJson(cipher, where, staticCodeSchema, row.staticCodeEnc)
  } catch (error) {
    if (!(error instanceof FieldDecryptionError)) throw error
    logError('access_static_code_unreadable', error, { accessPointId: row.id })
    return null
  }
}

function readInstructions(row: PointRow): AccessPointContent['instructions'] {
  if (row.instructions === null) return null
  const parsed = instructionsSchema.safeParse(row.instructions)
  if (parsed.success) return parsed.data
  logError('access_instructions_invalid', null, { accessPointId: row.id })
  return null
}

/** A stored label the app cannot read is logged (the point id only) and treated as none: the name shows instead. */
function readLabel(row: PointRow): AccessPointLabel | null {
  if (row.label === null) return null
  const parsed = labelSchema.safeParse(row.label)
  if (parsed.success) return parsed.data
  logError('access_label_invalid', null, { accessPointId: row.id })
  return null
}

/** What the guest page shows for the access points it picked: name, decrypted static code and the instructions. */
export async function loadAccessPointContent(
  db: AccessDb,
  cipher: FieldCipher,
  accessPointIds: readonly string[],
): Promise<ReadonlyMap<string, AccessPointContent>> {
  if (accessPointIds.length === 0) return new Map()
  const rows = await db
    .select()
    .from(accessPoint)
    .where(inArray(accessPoint.id, [...accessPointIds]))
  return new Map(
    rows.map((row): [string, AccessPointContent] => [
      row.id,
      {
        name: row.name,
        label: readLabel(row),
        staticCode: readStaticCode(cipher, row),
        instructions: readInstructions(row),
        guideId: row.guideId,
      },
    ]),
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Writes

export type ApplyError =
  /** The stay already has a live, not held grant on this point (the partial unique index). */
  | { readonly kind: 'live_grant_exists'; readonly grantId: string }
  /** The key name is already used by another grant (names are never reused). */
  | { readonly kind: 'key_name_taken'; readonly grantId: string }
  /** The stored grant is no longer in the state the model saw (status, held flag or attempt counters moved). */
  | { readonly kind: 'conflict'; readonly grantId: string }
  /** The model refuses this event for the grant's state (e.g. protected). */
  | {
      readonly kind: 'refused'
      readonly grantId: string
      readonly error: TransitionError
    }
  /** The action names a grant that is not in the snapshot the caller passed. */
  | { readonly kind: 'unknown_grant'; readonly grantId: string }

/** An `ApplyError` plus the position of the action that caused it (0-based). */
export type ApplyFailure = ApplyError & { readonly actionIndex: number }

/** The constraint name when `error` is a unique violation (the driver error is the `cause` of Drizzle's), else null. */
function uniqueViolationOf(error: unknown): string | null {
  const cause =
    error instanceof Error && error.cause instanceof Error ? error.cause : error
  if (typeof cause !== 'object' || cause === null) return null
  if (!('code' in cause) || cause.code !== UNIQUE_VIOLATION) return null
  return 'constraint' in cause && typeof cause.constraint === 'string'
    ? cause.constraint
    : ''
}

/** Runs `write` in a savepoint (or its own transaction): a unique violation is returned, not thrown. */
async function guardedWrite<T>(
  db: AccessDb,
  write: (tx: AccessDb) => Promise<T>,
): Promise<Result<T, string>> {
  try {
    return ok(await db.transaction(write))
  } catch (error) {
    const constraint = uniqueViolationOf(error)
    if (constraint === null) throw error
    return err(constraint)
  }
}

function insertConflict(constraint: string, grantId: string): ApplyError {
  return constraint === KEY_NAME_CONSTRAINT
    ? { kind: 'key_name_taken', grantId }
    : { kind: 'live_grant_exists', grantId }
}

/**
 * Inserts a `planned` grant with its PIN encrypted. A second live grant for the stay and point, or a reused key
 * name, comes back as an error. Returns the grant as the model sees it.
 */
export async function insertPlannedGrant(
  db: AccessDb,
  cipher: FieldCipher,
  grant: NewGrant,
): Promise<Result<Grant, ApplyError>> {
  const pinEnc = encryptJson(
    cipher,
    pinLocation(grant.id),
    pinSchema,
    grant.pin,
  )
  const written = await guardedWrite(db, async (tx) => {
    const rows = await tx
      .insert(accessGrant)
      .values({
        id: grant.id,
        stayId: grant.stayId,
        accessPointId: grant.accessPointId,
        apartmentId: grant.apartmentId,
        replacesGrantId: grant.replacesGrantId,
        providerKeyName: grant.providerKeyName,
        pinEnc,
        startsAt: grant.startsAt,
        endsAt: grant.endsAt,
        status: 'planned',
      })
      .returning()
    return rows.at(0)
  })
  if (!written.ok) return err(insertConflict(written.error, grant.id))
  if (written.value === undefined)
    throw new Error('Insert returned no access grant row')
  return ok(grantFromRow(written.value, grant.deviceId, grant.pin))
}

/** The caller's event with a free-text failure reason cut down to a provider error kind (never a PIN or reply). */
function safeEvent(event: GrantEvent): GrantEvent {
  if (event.type !== 'call_failed') return event
  return { ...event, error: errorKindOf(event.error) ?? 'unknown' }
}

/**
 * Applies one event through `applyGrantEvent` and saves it, only if the stored grant still matches `grant` (status,
 * held flag, attempt counters); otherwise `conflict`. `first_shown_at` and `chat_sent_at` are never written here.
 * Lifting a hold or retrying a failed grant is refused as `live_grant_exists` when another live grant holds the slot.
 */
export async function transitionGrant(
  db: AccessDb,
  grant: Grant,
  event: GrantEvent,
  rules: GrantRules,
): Promise<Result<Grant, ApplyError>> {
  const next = applyGrantEvent(grant, safeEvent(event), rules)
  if (!next.ok)
    return err({ kind: 'refused', grantId: grant.id, error: next.error })
  const g = next.value
  const written = await guardedWrite(db, (tx) =>
    tx
      .update(accessGrant)
      .set({
        status: g.status,
        revokeHeld: g.revokeHeld,
        attempts: g.attempts,
        deleteAttempts: g.deleteAttempts,
        lastAttemptAt: g.lastAttemptAt,
        lastError: errorKindOf(g.lastError),
        confirmedAt: g.confirmedAt,
        providerKeyId: g.providerKeyId,
        startsAt: g.startsAt,
        endsAt: g.endsAt,
        revokeReason: g.revokeReason,
        revokedAt: g.revokedAt,
      })
      .where(
        and(
          eq(accessGrant.id, grant.id),
          eq(accessGrant.status, grant.status),
          eq(accessGrant.revokeHeld, grant.revokeHeld),
          eq(accessGrant.attempts, grant.attempts),
          eq(accessGrant.deleteAttempts, grant.deleteAttempts),
        ),
      )
      .returning({ id: accessGrant.id }),
  )
  if (!written.ok) return err({ kind: 'live_grant_exists', grantId: grant.id })
  if (written.value.length === 0)
    return err({ kind: 'conflict', grantId: grant.id })
  return ok({ ...g, lastError: errorKindOf(g.lastError) })
}

export interface ApplyContext {
  /** The grants the diff was made from: each transition is checked against the state in this snapshot. */
  readonly grants: readonly Grant[]
  readonly rules: GrantRules
}

async function applyOne(
  db: AccessDb,
  cipher: FieldCipher,
  action: DiffAction,
  byId: ReadonlyMap<string, Grant>,
  rules: GrantRules,
): Promise<Result<Grant, ApplyError>> {
  if (action.kind === 'plan')
    return insertPlannedGrant(db, cipher, action.grant)
  const current = byId.get(action.grantId)
  if (current === undefined)
    return err({ kind: 'unknown_grant', grantId: action.grantId })
  return transitionGrant(db, current, action.event, rules)
}

/**
 * Applies the diff's actions in the order given (retire before release, new grants last). Stops at the first error
 * and returns it with the action's position; earlier actions are already written in the caller's transaction, so the
 * caller rolls back (throws) unless it wants a partial run. On success: the snapshot after all actions (changed grants
 * replaced, new ones appended).
 */
export async function applyDiffActions(
  db: AccessDb,
  cipher: FieldCipher,
  actions: readonly DiffAction[],
  context: ApplyContext,
): Promise<Result<readonly Grant[], ApplyFailure>> {
  let byId: ReadonlyMap<string, Grant> = new Map(
    context.grants.map((g) => [g.id, g]),
  )
  for (const [actionIndex, action] of actions.entries()) {
    const result = await applyOne(db, cipher, action, byId, context.rules)
    if (!result.ok) return err({ ...result.error, actionIndex })
    byId = new Map([...byId, [result.value.id, result.value]])
  }
  return ok([...byId.values()])
}

/** Records that the guest was shown this code, once: later calls change nothing. Returns whether a row changed. */
export async function markGrantShown(
  db: AccessDb,
  grantId: string,
  at: Date,
): Promise<boolean> {
  const rows = await db
    .update(accessGrant)
    .set({ firstShownAt: at })
    .where(and(eq(accessGrant.id, grantId), isNull(accessGrant.firstShownAt)))
    .returning({ id: accessGrant.id })
  return rows.length > 0
}

/** Records that the code went out in the platform chat, once. Returns whether a row changed. */
export async function markChatSent(
  db: AccessDb,
  grantId: string,
  at: Date,
): Promise<boolean> {
  const rows = await db
    .update(accessGrant)
    .set({ chatSentAt: at })
    .where(and(eq(accessGrant.id, grantId), isNull(accessGrant.chatSentAt)))
    .returning({ id: accessGrant.id })
  return rows.length > 0
}

/**
 * Retention (data-model.md): a grant's PIN is cleared once the grant ended before `cutoff` (the purge passes its end
 * plus 7 days). Deletes at the keypad use the key id, never the PIN, so a cleared PIN blocks nothing. Returns how
 * many PINs were cleared.
 */
export async function purgeGrantPinsEndedBefore(
  db: AccessDb,
  cutoff: Date,
): Promise<number> {
  const rows = await db
    .update(accessGrant)
    .set({ pinEnc: null })
    .where(and(lt(accessGrant.endsAt, cutoff), isNotNull(accessGrant.pinEnc)))
    .returning({ id: accessGrant.id })
  return rows.length
}
