// Stay reads: what apply-booking reads, the stay read model, and the row <-> model mapping that repo-writes.ts
// shares. Both files are on the module's server door.
// Every function takes the Drizzle client or a transaction first, so a flow can compose them in one transaction.
// Nothing here throws for an expected outcome (a repeated event, a lost race, a missing row): those are typed
// results. A stored row the model cannot represent (a CHECK-bypassing edit) throws, naming the column only.
import { readEnum } from '#/platform/db/read-enum'
import { and, asc, eq, gte, lte, max, sql } from 'drizzle-orm'
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres'
import type { PgDatabase } from 'drizzle-orm/pg-core'
import { FieldDecryptionError } from '#/platform/crypto/field-encryption'
import type {
  FieldCipher,
  FieldLocation,
} from '#/platform/crypto/field-encryption'
import { logError } from '#/platform/log'
import { isCalendarDay } from '#/shared/sofia-time'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import type { IgnoreReason } from './model/apply'
import type { StayFacts } from './model/stay-facts'
import { stayRecordOf } from './model/stay-record'
import type { StayRecord } from './model/stay-record'
import type { BEDS24_EVENT_SOURCES } from './model/code-lists'
import {
  BEDS24_STATUSES,
  NO_SHOW_SOURCES,
  STAY_CHANNELS,
  STAY_STATUSES,
} from './model/code-lists'
import { beds24Event, stay } from './schema'

/** The Drizzle client or a transaction. */
// The schema argument is `unknown`-valued so both getDb() (typed with the app schema) and a bare drizzle() fit.
export type StaysDb = PgDatabase<NodePgQueryResultHKT, Record<string, unknown>>

export type Beds24EventSource = (typeof BEDS24_EVENT_SOURCES)[number]

/** The note of a message ignored for a modifiedTime too far ahead (decideApply's `future_time`). */
const FUTURE_TIME_NOTE: IgnoreReason = 'future_time'

type StayRow = typeof stay.$inferSelect

const LEAD_NAME_COLUMN = 'lead_name_enc'
export const leadNameWhere = (rowId: string): FieldLocation => ({
  table: 'stay',
  column: LEAD_NAME_COLUMN,
  rowId,
})

// --- Row <-> model ---------------------------------------------------------------------------------------------

function required<T>(value: T | null, column: string): T {
  if (value === null) throw new Error(`stay.${column} is empty`)
  return value
}

/**
 * The lead name of a row. One ciphertext that cannot be read (a hand edit, a partial restore, a value copied from
 * another row) must not stop every listing, the door-code reconcile, the alert checks and the purge:
 * only a FieldDecryptionError is caught, the stay id is logged, and the read model says the name is
 * unreadable. Anything else (a bug, a lost database) still throws. A wrong key makes every row unreadable at once;
 * then the logs, not this read, are how the owner finds out.
 */
export function leadNameOf(
  row: StayRow,
  cipher: FieldCipher,
): { readonly leadName: string | null; readonly unreadable: boolean } {
  if (row.leadNameEnc === null) return { leadName: null, unreadable: false }
  try {
    return {
      leadName: cipher.decrypt(leadNameWhere(row.id), row.leadNameEnc),
      unreadable: false,
    }
  } catch (error) {
    if (!(error instanceof FieldDecryptionError)) throw error
    logError('stay_lead_name_unreadable', error, { stayId: row.id })
    return { leadName: null, unreadable: true }
  }
}

export function factsOf(
  row: StayRow,
  lead: { readonly leadName: string | null },
): StayFacts {
  return {
    id: row.id,
    beds24BookingId: row.beds24BookingId,
    beds24MasterId: row.beds24MasterId,
    beds24RoomId: row.beds24RoomId,
    apartmentId: row.apartmentId,
    status: readEnum(STAY_STATUSES, row.status, 'stay.status'),
    beds24Status: readEnum(
      BEDS24_STATUSES,
      row.beds24Status,
      'stay.beds24_status',
    ),
    beds24SubStatus: row.beds24SubStatus,
    channel: readEnum(STAY_CHANNELS, row.channel, 'stay.channel'),
    otaReference: row.otaReference,
    arrivalOn: row.arrivalOn,
    departureOn: row.departureOn,
    checkInAt: row.checkInAt,
    checkOutAt: row.checkOutAt,
    timesOverridden: row.timesOverridden,
    numAdult: row.numAdult,
    numChild: row.numChild,
    leadName: lead.leadName,
    noShowAt: row.noShowAt,
    noShowBy:
      row.noShowBy === null
        ? null
        : readEnum(NO_SHOW_SOURCES, row.noShowBy, 'stay.no_show_by'),
    cancelledAt: row.cancelledAt,
    beds24ModifiedAt: required(row.beds24ModifiedAt, 'beds24_modified_at'),
    beds24LinkItemId: row.beds24LinkItemId,
    lastSyncedAt: required(row.lastSyncedAt, 'last_synced_at'),
  }
}

/** How a read treats the lead name. Left out, it is decrypted. */
export interface LeadNameOptions {
  /**
   * False for a caller that never shows the name (the door-code reconciler, the purge, the registration planner):
   * the ciphertext is not decrypted, so a name that cannot be read neither costs a decrypt nor logs. The record then
   * has `leadName` null and `leadNameUnreadable` false, and `leadNameStored` says whether a ciphertext is there.
   * Never use it for a read that feeds an apply or an alert about unreadable names.
   */
  readonly decryptName?: boolean
}

function recordOf(
  row: StayRow,
  cipher: FieldCipher,
  options: LeadNameOptions = {},
): StayRecord {
  const lead =
    options.decryptName === false
      ? { leadName: null, unreadable: false }
      : leadNameOf(row, cipher)
  return stayRecordOf(factsOf(row, lead), {
    estiPortalConfirmedAt: row.estiPortalConfirmedAt,
    leftEarlyOn: row.leftEarlyOn,
    estiPriceOverride: row.estiPriceOverride,
    fallbackShownAt: row.fallbackShownAt,
    purgedAt: row.purgedAt,
    leadNameUnreadable: lead.unreadable,
    leadNameStored: row.leadNameEnc !== null,
  })
}

// --- Reads -----------------------------------------------------------------------------------------------------

/**
 * What `decideApply` needs for one incoming message. There is deliberately no "already recorded" flag: Beds24's
 * modifiedTime has one-second resolution, so a second change inside the same second shares it. The flow always
 * runs decideApply and persistApply; persistApply answers `already_recorded` only for a true re-delivery.
 */
export interface ApplyBasis {
  /** The stored stay as the apply rules' input, or null when the booking is new. */
  readonly existing: StayFacts | null
  /**
   * decideApply's 4th argument: the largest beds24_event.modified_at for the booking, whatever the outcome, except
   * messages ignored as `future_time` (one bad time must not make every real later change stale).
   */
  readonly highestSeenModifiedAt: Date | null
  /** The stored stay's personal data was purged (`purged_at` set): decideApply's `existingPurged`. */
  readonly existingPurged: boolean
}

export async function loadApplyBasis(
  db: StaysDb,
  cipher: FieldCipher,
  bookingId: number,
): Promise<ApplyBasis> {
  const row = (
    await db.select().from(stay).where(eq(stay.beds24BookingId, bookingId))
  ).at(0)
  const highest = (
    await db
      .select({ at: max(beds24Event.modifiedAt) })
      .from(beds24Event)
      .where(
        and(
          eq(beds24Event.bookingId, bookingId),
          sql`${beds24Event.note} is distinct from ${FUTURE_TIME_NOTE}`,
        ),
      )
  ).at(0)
  return {
    existing: row === undefined ? null : factsOf(row, leadNameOf(row, cipher)),
    highestSeenModifiedAt: highest?.at ?? null,
    existingPurged: row?.purgedAt != null,
  }
}

export async function getStayRecord(
  db: StaysDb,
  cipher: FieldCipher,
  id: string,
  options?: LeadNameOptions,
): Promise<StayRecord | null> {
  const row = (await db.select().from(stay).where(eq(stay.id, id))).at(0)
  return row === undefined ? null : recordOf(row, cipher, options)
}

/**
 * The stay, its row locked until the caller's transaction ends: a write that has not committed yet is waited for and
 * then read, and no other write can change the row before this transaction decides on it. The lock is `FOR NO KEY
 * UPDATE`: it still blocks every update of the row and every other lock taken to update it, but not the key-share lock
 * a new row of another table takes to refer to the stay (a registration row the ЕСТИ plan inserts), so a caller that
 * then waits for such a writer's other rows does not deadlock with it.
 */
export async function getStayRecordForUpdate(
  tx: StaysDb,
  cipher: FieldCipher,
  id: string,
  options?: LeadNameOptions,
): Promise<StayRecord | null> {
  const row = (
    await tx.select().from(stay).where(eq(stay.id, id)).for('no key update')
  ).at(0)
  return row === undefined ? null : recordOf(row, cipher, options)
}

export interface StayWindow {
  /** Sofia calendar days, inclusive. */
  readonly fromDay: string
  readonly toDay: string
}

/** Stays present on at least one day of the window (arrival on or before its end, departure on or after its start). */
export async function listStaysInWindow(
  db: StaysDb,
  cipher: FieldCipher,
  window: StayWindow,
  options?: LeadNameOptions,
): Promise<Result<readonly StayRecord[], 'invalid_window'>> {
  const { fromDay, toDay } = window
  if (!isCalendarDay(fromDay) || !isCalendarDay(toDay) || fromDay > toDay) {
    return err('invalid_window')
  }
  const rows = await db
    .select()
    .from(stay)
    .where(and(lte(stay.arrivalOn, toDay), gte(stay.departureOn, fromDay)))
    .orderBy(asc(stay.arrivalOn), asc(stay.id))
  return ok(rows.map((row) => recordOf(row, cipher, options)))
}
