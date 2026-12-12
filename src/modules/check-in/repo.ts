// Check-in queries: the stay's check-in row, its guests (identity encrypted in `identity_enc`, decision 92 and
// architecture section 9) and the purge that empties identities. Every function takes the Drizzle client or a
// transaction first, so a flow composes them in one transaction. Identity values never reach errors or logs.
import {
  and,
  asc,
  eq,
  isNotNull,
  isNull,
  ne,
  notInArray,
  sql,
} from 'drizzle-orm'
import {
  FieldDecryptionError,
  decryptJson,
  encryptJson,
} from '#/platform/crypto/field-encryption'
import type {
  FieldCipher,
  FieldDecryptionReason,
  FieldLocation,
} from '#/platform/crypto/field-encryption'
import type { CitizenshipGroup } from '#/shared/countries'
import type { AppDb } from '#/platform/db/client'
import { readEnum, readEnumOrNull } from '#/platform/db/read-enum'
import { logError } from '#/platform/log'
import { newId } from '#/shared/ids'
import type {
  CheckInLocale,
  CheckInStatus,
  CompletedBy,
  GuestEntryMethod,
} from './model/completion'
import { isMinorOn } from './model/calendar'
import { effectiveGuestDates } from './model/guest-dates'
import type { GuestStatus } from './model/guest-status'
import { identitySchema } from './model/identity'
import { PRIVACY_NOTICE_VERSION } from './model/privacy-notice'
import type { Identity } from './model/identity'
import {
  CHECK_IN_COMPLETED_BY,
  CHECK_IN_LOCALES,
  CHECK_IN_STATUSES,
  CITIZENSHIP_GROUPS,
  GUEST_ENTRY_METHODS,
  GUEST_STATUSES,
} from './model/code-lists'
import { checkIn, guest } from './schema'

/** The Drizzle client or a transaction: the platform's AppDb (accepts getDb() and its transactions). */
export type CheckInDb = AppDb

export interface CheckInRecord {
  readonly id: string
  readonly stayId: string
  readonly status: CheckInStatus
  readonly houseRulesVersion: number | null
  readonly houseRulesAcceptedAt: Date | null
  readonly privacyConfirmedAt: Date | null
  /** The privacy notice version confirmed; null for confirmations from before it was stored. */
  readonly privacyNoticeVersion: number | null
  readonly completedAt: Date | null
  readonly completedBy: CompletedBy | null
  readonly releasedAt: Date | null
  readonly releasedNote: string | null
  readonly locale: CheckInLocale | null
  readonly guestsScanned: number
}

export interface GuestRecord {
  readonly id: string
  readonly stayId: string
  readonly checkInId: string
  readonly position: number
  readonly isLead: boolean
  readonly isMinor: boolean
  readonly citizenshipGroup: CitizenshipGroup | null
  readonly entryMethod: GuestEntryMethod
  readonly status: GuestStatus
  readonly arrivalOn: string | null
  readonly departureOn: string | null
  /** Null once purged or erased (`purgedAt` set). */
  readonly identity: Identity | null
  readonly purgedAt: Date | null
}

export interface NewGuest {
  readonly isLead: boolean
  readonly entryMethod: GuestEntryMethod
  /** Parsed with parseIdentity (a draft may be partial); re-validated with identitySchema before encryption. */
  readonly identity: Identity
  readonly isMinor?: boolean
  readonly citizenshipGroup?: CitizenshipGroup | null
  readonly arrivalOn?: string | null
  readonly departureOn?: string | null
}

/** What an edit may change; absent keys stay as stored. Confirming = `status: 'confirmed'` plus the identity. */
export interface GuestChanges {
  readonly identity?: Identity
  readonly status?: GuestStatus
  readonly isLead?: boolean
  readonly isMinor?: boolean
  readonly citizenshipGroup?: CitizenshipGroup | null
  readonly entryMethod?: GuestEntryMethod
  readonly arrivalOn?: string | null
  readonly departureOn?: string | null
}

/** A guest is always reached through its stay, so a guest link can never touch another stay's guest. */
export interface GuestRef {
  readonly stayId: string
  readonly guestId: string
}

const IDENTITY_TABLE = 'guest'
const IDENTITY_COLUMN = 'identity_enc'

/**
 * A stored identity could not be read. The message names the table and column only (architecture section 9); the
 * row id is kept as a property for the caller's own handling (an alert subject, a retry), never in the message,
 * and nothing stored, decrypted or key-related is carried at all.
 */
export class IdentityDecryptionError extends Error {
  readonly table = IDENTITY_TABLE
  readonly column = IDENTITY_COLUMN
  readonly rowId: string
  readonly reason: FieldDecryptionReason

  constructor(rowId: string, reason: FieldDecryptionReason) {
    super(`Cannot decrypt ${IDENTITY_TABLE}.${IDENTITY_COLUMN} (${reason})`)
    this.name = 'IdentityDecryptionError'
    this.rowId = rowId
    this.reason = reason
  }
}

type CheckInRow = typeof checkIn.$inferSelect
type GuestRow = typeof guest.$inferSelect

function toCheckIn(row: CheckInRow): CheckInRecord {
  return {
    id: row.id,
    stayId: row.stayId,
    status: readEnum(CHECK_IN_STATUSES, row.status, 'check_in.status'),
    houseRulesVersion: row.houseRulesVersion,
    houseRulesAcceptedAt: row.houseRulesAcceptedAt,
    privacyConfirmedAt: row.privacyConfirmedAt,
    privacyNoticeVersion: row.privacyNoticeVersion,
    completedAt: row.completedAt,
    completedBy: readEnumOrNull(
      CHECK_IN_COMPLETED_BY,
      row.completedBy,
      'check_in.completed_by',
    ),
    releasedAt: row.releasedAt,
    releasedNote: row.releasedNote,
    locale: readEnumOrNull(CHECK_IN_LOCALES, row.locale, 'check_in.locale'),
    guestsScanned: row.guestsScanned,
  }
}

function identityLocation(guestId: string): FieldLocation {
  return { table: IDENTITY_TABLE, column: IDENTITY_COLUMN, rowId: guestId }
}

function encryptIdentity(
  cipher: FieldCipher,
  guestId: string,
  identity: Identity,
): string {
  return encryptJson(
    cipher,
    identityLocation(guestId),
    identitySchema,
    identity,
  )
}

function decryptIdentity(
  cipher: FieldCipher,
  guestId: string,
  stored: string | null,
): Identity | null {
  if (stored === null) return null
  try {
    return decryptJson(
      cipher,
      identityLocation(guestId),
      identitySchema,
      stored,
    )
  } catch (error) {
    if (error instanceof FieldDecryptionError)
      throw new IdentityDecryptionError(guestId, error.reason)
    throw error
  }
}

function toGuest(cipher: FieldCipher, row: GuestRow): GuestRecord {
  return {
    id: row.id,
    stayId: row.stayId,
    checkInId: row.checkInId,
    position: row.position,
    isLead: row.isLead,
    isMinor: row.isMinor,
    citizenshipGroup: readEnumOrNull(
      CITIZENSHIP_GROUPS,
      row.citizenshipGroup,
      'guest.citizenship_group',
    ),
    entryMethod: readEnum(
      GUEST_ENTRY_METHODS,
      row.entryMethod,
      'guest.entry_method',
    ),
    status: readEnum(GUEST_STATUSES, row.status, 'guest.status'),
    arrivalOn: row.arrivalOn,
    departureOn: row.departureOn,
    identity: decryptIdentity(cipher, row.id, row.identityEnc),
    purgedAt: row.purgedAt,
  }
}

/** The check-in of a stay, or null when it has none yet. */
export async function getCheckIn(
  db: CheckInDb,
  stayId: string,
): Promise<CheckInRecord | null> {
  const row = (
    await db.select().from(checkIn).where(eq(checkIn.stayId, stayId))
  ).at(0)
  return row ? toCheckIn(row) : null
}

/** The stay's check-in, created (not_started) if missing. Safe to race: `stay_id` is unique. */
export async function getOrCreateCheckIn(
  db: CheckInDb,
  stayId: string,
  options: { readonly locale?: CheckInLocale } = {},
): Promise<CheckInRecord> {
  await db
    .insert(checkIn)
    .values({ id: newId(), stayId, locale: options.locale ?? null })
    .onConflictDoNothing({ target: checkIn.stayId })
  const found = await getCheckIn(db, stayId)
  if (!found)
    throw new Error('getOrCreateCheckIn: the check-in was not created')
  return found
}

/**
 * Saves a new guest (a draft unless the caller says otherwise) at the next position of the check-in. The id is
 * made first, because it is bound into the ciphertext. Returns the guest with the identity as stored.
 */
export async function addGuest(
  db: CheckInDb,
  cipher: FieldCipher,
  owner: Pick<CheckInRecord, 'id' | 'stayId'>,
  input: NewGuest,
): Promise<GuestRecord> {
  const id = newId()
  const row = (
    await db
      .insert(guest)
      .values({
        id,
        stayId: owner.stayId,
        checkInId: owner.id,
        position: sql`(select coalesce(max(${guest.position}), 0) + 1 from ${guest} where ${guest.checkInId} = ${owner.id})`,
        isLead: input.isLead,
        isMinor: input.isMinor ?? false,
        citizenshipGroup: input.citizenshipGroup ?? null,
        entryMethod: input.entryMethod,
        arrivalOn: input.arrivalOn ?? null,
        departureOn: input.departureOn ?? null,
        identityEnc: encryptIdentity(cipher, id, input.identity),
      })
      .returning()
  ).at(0)
  if (!row) throw new Error('addGuest: no row returned')
  return toGuest(cipher, row)
}

/** The stay's guests in the order they were added, identities decrypted. Throws IdentityDecryptionError. */
export async function listGuests(
  db: CheckInDb,
  cipher: FieldCipher,
  stayId: string,
): Promise<readonly GuestRecord[]> {
  return (await guestRows(db, stayId)).map((row) => toGuest(cipher, row))
}

function guestRows(db: CheckInDb, stayId: string) {
  return db
    .select()
    .from(guest)
    .where(eq(guest.stayId, stayId))
    .orderBy(asc(guest.position), asc(guest.id))
}

// Reminders only need dates and counts. They can still run when one encrypted identity is damaged.
export async function listGuestReminderFacts(db: CheckInDb, stayId: string) {
  const rows = await db
    .select({
      id: guest.id,
      status: guest.status,
      arrivalOn: guest.arrivalOn,
      createdAt: guest.createdAt,
      purgedAt: guest.purgedAt,
    })
    .from(guest)
    .where(eq(guest.stayId, stayId))
  return rows.map((row) => ({
    ...row,
    status: readEnum(GUEST_STATUSES, row.status, 'guest.status'),
  }))
}

export interface RegistrationGuest extends GuestRecord {
  readonly identityUnreadable: boolean
}

/** Only for registration and masked admin views. A damaged ID must never be treated as a purge or an editable blank. */
export async function listRegistrationGuests(
  db: CheckInDb,
  cipher: FieldCipher,
  stayId: string,
): Promise<readonly RegistrationGuest[]> {
  const rows = await guestRows(db, stayId)
  return rows.map((row) => {
    try {
      return { ...toGuest(cipher, row), identityUnreadable: false }
    } catch (error) {
      if (!(error instanceof IdentityDecryptionError)) throw error
      logError('registration_identity_unreadable', error, {
        stayId,
        reason: error.reason,
      })
      return {
        ...toGuest(cipher, { ...row, identityEnc: null }),
        identityUnreadable: true,
      }
    }
  })
}

/**
 * Edits a guest of the stay; null when there is no such guest in that stay or it was purged (an edit must not
 * bring purged data back). A new identity is encrypted again with a fresh IV.
 */
export async function updateGuest(
  db: CheckInDb,
  cipher: FieldCipher,
  ref: GuestRef,
  changes: GuestChanges,
): Promise<GuestRecord | null> {
  const { identity, ...columns } = changes
  const row = (
    await db
      .update(guest)
      .set({
        ...columns,
        ...(identity === undefined
          ? {}
          : { identityEnc: encryptIdentity(cipher, ref.guestId, identity) }),
      })
      .where(
        and(
          eq(guest.id, ref.guestId),
          eq(guest.stayId, ref.stayId),
          isNull(guest.purgedAt),
        ),
      )
      .returning()
  ).at(0)
  return row ? toGuest(cipher, row) : null
}

async function updateCheckIn(
  db: CheckInDb,
  checkInId: string,
  values: Partial<typeof checkIn.$inferInsert>,
): Promise<CheckInRecord | null> {
  const row = (
    await db
      .update(checkIn)
      .set(values)
      .where(eq(checkIn.id, checkInId))
      .returning()
  ).at(0)
  return row ? toCheckIn(row) : null
}

/** Records which version of the house rules was accepted and when (decision 71). */
export async function acceptHouseRules(
  db: CheckInDb,
  checkInId: string,
  acceptance: { readonly version: number; readonly at: Date },
): Promise<CheckInRecord | null> {
  return updateCheckIn(db, checkInId, {
    houseRulesVersion: acceptance.version,
    houseRulesAcceptedAt: acceptance.at,
  })
}

/**
 * The lead guest confirmed that the other guests were told about the privacy notice: when, and which version of the
 * notice this build shows (PRIVACY_NOTICE_VERSION), as the house-rules acceptance records its version.
 */
export async function confirmPrivacy(
  db: CheckInDb,
  checkInId: string,
  at: Date,
): Promise<CheckInRecord | null> {
  return updateCheckIn(db, checkInId, {
    privacyConfirmedAt: at,
    privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
  })
}

/**
 * Marks the check-in completed (after evaluateCheckIn said so). False when it already was: the first completion's
 * time and author are kept.
 */
export async function markCheckInCompleted(
  db: CheckInDb,
  checkInId: string,
  completion: { readonly completedBy: CompletedBy; readonly at: Date },
): Promise<boolean> {
  const rows = await db
    .update(checkIn)
    .set({
      status: 'completed',
      completedBy: completion.completedBy,
      completedAt: completion.at,
    })
    .where(and(eq(checkIn.id, checkInId), ne(checkIn.status, 'completed')))
    .returning({ id: checkIn.id })
  return rows.length > 0
}

/** Owner's "release access without check-in": only from not_started. False otherwise. */
export async function markCheckInReleased(
  db: CheckInDb,
  checkInId: string,
  release: { readonly at: Date; readonly note?: string | null },
): Promise<boolean> {
  const rows = await db
    .update(checkIn)
    .set({
      status: 'released',
      releasedAt: release.at,
      releasedNote: release.note ?? null,
    })
    .where(and(eq(checkIn.id, checkInId), eq(checkIn.status, 'not_started')))
    .returning({ id: checkIn.id })
  return rows.length > 0
}

/**
 * Purge and "erase guest data now": empties the house-rules evidence of the stay and the owner's free-text release
 * note (it can hold a name or a reason). Returns the rows changed.
 */
export async function clearHouseRulesRecord(
  db: CheckInDb,
  stayId: string,
): Promise<number> {
  const rows = await db
    .update(checkIn)
    .set({
      houseRulesVersion: null,
      houseRulesAcceptedAt: null,
      releasedNote: null,
    })
    .where(eq(checkIn.stayId, stayId))
    .returning({ id: checkIn.id })
  return rows.length
}

/** The retention purge for a stay: every guest not yet purged, drafts included. Returns how many were purged. */
export async function purgeStayGuestIdentities(
  db: CheckInDb,
  stayId: string,
  at: Date,
): Promise<number> {
  const rows = await db
    .update(guest)
    .set({ identityEnc: null, purgedAt: at })
    .where(and(eq(guest.stayId, stayId), isNull(guest.purgedAt)))
    .returning({ id: guest.id })
  return rows.length
}

export interface ReopenedCheckIn {
  /** Purged guest rows deleted. */
  readonly guestsRemoved: number
  /** Purged guest rows kept because another table refers to them; they are now non-lead drafts. */
  readonly guestsKept: number
}

/**
 * A stay whose personal data was purged is reinstated: the guest enters their data again. The purged
 * guest rows hold no identity, so they are deleted, except those in `keepGuestIds` (an ЕСТИ registration row still
 * refers to them): these stay as purged drafts that are not the lead, so they count for nothing and block no one
 * (the guest cap skips them). A completed check-in starts over (`not_started`); a released one stays released (the owner's decision). The
 * privacy confirmation is cleared in every case, so the guest confirms the notice again. Rows that were not purged
 * are not touched.
 */
export async function reopenPurgedCheckIn(
  db: CheckInDb,
  stayId: string,
  keepGuestIds: readonly string[],
): Promise<ReopenedCheckIn> {
  const purged = and(eq(guest.stayId, stayId), isNotNull(guest.purgedAt))
  const removed = await db
    .delete(guest)
    .where(
      keepGuestIds.length === 0
        ? purged
        : and(purged, notInArray(guest.id, [...keepGuestIds])),
    )
    .returning({ id: guest.id })
  const kept = await db
    .update(guest)
    .set({ status: 'draft', isLead: false })
    .where(purged)
    .returning({ id: guest.id })
  // The privacy confirmation belongs to the data that was purged: the guest is asked for it again.
  await db
    .update(checkIn)
    .set({ privacyConfirmedAt: null, privacyNoticeVersion: null })
    .where(eq(checkIn.stayId, stayId))
  await db
    .update(checkIn)
    .set({
      status: 'not_started',
      completedAt: null,
      completedBy: null,
      guestsScanned: 0,
    })
    .where(and(eq(checkIn.stayId, stayId), eq(checkIn.status, 'completed')))
  return { guestsRemoved: removed.length, guestsKept: kept.length }
}

/** The guest's minor flag as it should be stored: under 18 on their own (or the stay's) arrival day. */
function minorNow(record: GuestRecord, stayArrivalOn: string): boolean | null {
  const birthDate = record.identity?.birthDate
  if (birthDate === undefined) return null
  const { arrivalOn } = effectiveGuestDates(
    { arrivalOn: stayArrivalOn, departureOn: stayArrivalOn },
    record,
  )
  return isMinorOn(birthDate, arrivalOn)
}

/**
 * After the stay's dates change, re-derives each guest's stored `is_minor` from the birth date on their arrival day,
 * so counts and rules never keep a flag that was true for the old dates. Purged guests and guests with
 * no birth date are left alone. Returns the rows changed. Throws IdentityDecryptionError like listGuests.
 */
export async function syncMinorFlags(
  db: CheckInDb,
  cipher: FieldCipher,
  stay: { readonly id: string; readonly arrivalOn: string },
): Promise<number> {
  const guests = await listGuests(db, cipher, stay.id)
  const changed = guests.flatMap((record) => {
    const minor = minorNow(record, stay.arrivalOn)
    return minor === null || minor === record.isMinor
      ? []
      : [{ id: record.id, isMinor: minor }]
  })
  for (const { id, isMinor } of changed) {
    await db
      .update(guest)
      .set({ isMinor })
      .where(and(eq(guest.id, id), eq(guest.stayId, stay.id)))
  }
  return changed.length
}
