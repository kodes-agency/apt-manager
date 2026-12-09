// Stay queries: what apply-booking reads and writes, the stay read model, and the columns the owner sets by hand.
// Every function takes the Drizzle client or a transaction first, so a flow can compose them in one transaction.
// Nothing here throws for an expected outcome (a repeated event, a lost race, a missing row): those are typed
// results. A stored row the model cannot represent (a CHECK-bypassing edit) throws, naming the column only.
import { readEnum } from '#/platform/db/read-enum'
import {
  and,
  asc,
  eq,
  gte,
  isNotNull,
  isNull,
  lte,
  max,
  or,
  sql,
} from 'drizzle-orm'
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres'
import type { PgDatabase, PgUpdateSetSource } from 'drizzle-orm/pg-core'
import { FieldDecryptionError } from '#/platform/crypto/field-encryption'
import type {
  FieldCipher,
  FieldLocation,
} from '#/platform/crypto/field-encryption'
import { logError } from '#/platform/log'
import { isCalendarDay } from '#/shared/sofia-time'
import { newId } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { eventRecordOf } from './model/apply'
import type { ApplyDecision, IgnoreReason } from './model/apply'
import { sameStayContent } from './model/same-content'
import type { StayFacts } from './model/stay-facts'
import { stayRecordOf } from './model/stay-record'
import type { StayRecord } from './model/stay-record'
import { settingsStayTimes } from './model/times'
import type { StayTimeSettings, StayTimes } from './model/times'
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
const leadNameWhere = (rowId: string): FieldLocation => ({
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
 * another row) must not stop every listing, the door-code reconcile, the alert checks and the purge (review L7-02,
 * L2-05): only a FieldDecryptionError is caught, the stay id is logged, and the read model says the name is
 * unreadable. Anything else (a bug, a lost database) still throws. A wrong key makes every row unreadable at once;
 * then the logs, not this read, are how the owner finds out.
 */
function leadNameOf(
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

function factsOf(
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
    leftEarlyOn: row.leftEarlyOn,
    estiPriceOverride: row.estiPriceOverride,
    fallbackShownAt: row.fallbackShownAt,
    purgedAt: row.purgedAt,
    leadNameUnreadable: lead.unreadable,
    leadNameStored: row.leadNameEnc !== null,
  })
}

/** The columns apply-booking owns. Leaves left_early_on, esti_price_override, fallback_shown_at, purged_at alone. */
function applyColumns(facts: StayFacts, cipher: FieldCipher) {
  return {
    beds24BookingId: facts.beds24BookingId,
    beds24MasterId: facts.beds24MasterId,
    beds24RoomId: facts.beds24RoomId,
    apartmentId: facts.apartmentId,
    status: facts.status,
    beds24Status: facts.beds24Status,
    beds24SubStatus: facts.beds24SubStatus,
    channel: facts.channel,
    otaReference: facts.otaReference,
    arrivalOn: facts.arrivalOn,
    departureOn: facts.departureOn,
    checkInAt: facts.checkInAt,
    checkOutAt: facts.checkOutAt,
    timesOverridden: facts.timesOverridden,
    numAdult: facts.numAdult,
    numChild: facts.numChild,
    leadNameEnc:
      facts.leadName === null
        ? null
        : cipher.encrypt(leadNameWhere(facts.id), facts.leadName),
    noShowAt: facts.noShowAt,
    noShowBy: facts.noShowBy,
    cancelledAt: facts.cancelledAt,
    beds24ModifiedAt: facts.beds24ModifiedAt,
    beds24LinkItemId: facts.beds24LinkItemId,
    lastSyncedAt: facts.lastSyncedAt,
  }
}

/**
 * An update that carries no lead name must not write NULL over the stored one. `decideApply` keeps the stored name
 * when Beds24 sends none (KEEP_LEAD_NAME_WHEN_MISSING), so a missing name here means the stored one is empty or
 * unreadable. An unreadable ciphertext may be readable again (the right key put back after a mix-up), so the
 * update leaves the column as it is; a name Beds24 does send is written fresh and heals the row. The create path
 * has nothing stored and writes NULL as before. (If that constant were ever false, "Beds24 cleared the name" would
 * no longer clear the stored one; the purge still removes it.) Review DATA-1.
 */
function keepStoredLeadNameWhenMissing(facts: StayFacts) {
  return facts.leadName === null
    ? { leadNameEnc: sql`${stay.leadNameEnc}` }
    : {}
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
   * messages ignored as `future_time` (one bad time must not make every real later change stale, review B8).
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

// --- Apply -----------------------------------------------------------------------------------------------------

export interface ApplyWrite {
  readonly decision: ApplyDecision
  /** The booking and Beds24 `modifiedTime` of the message; for create/update they equal the decision's stay. */
  readonly bookingId: number
  readonly modifiedAt: Date
  readonly source: Beds24EventSource
  readonly receivedAt: Date
  /**
   * A message whose (booking, modifiedAt) is recorded already but which brings other content (two changes inside
   * one Beds24 second). `apply` (default): applied, and the event row takes the new outcome. `refuse`: nothing is
   * written and the result is the `tie` error, so the flow can read the booking from Beds24 instead of trusting
   * either body's order (review B2).
   */
  readonly tie?: 'apply' | 'refuse'
}

export interface PersistedApply {
  readonly eventId: string
  /** The stay written, or null when the decision was stale or ignored (only the event row was written). */
  readonly stayId: string | null
}

/**
 * `already_recorded`: the same (booking, modifiedAt) was recorded before with the same content (a re-delivery).
 * `stay_exists`: a create lost to a concurrent create of the same booking.
 * `concurrent_update`: an update found the stay gone or already written by a newer message.
 * `tie`: (with `tie: 'refuse'`) the second was recorded with other content; see ApplyWrite.tie.
 * In every case nothing of this call is left behind, whether or not the caller passed a transaction.
 */
export type PersistApplyError =
  'already_recorded' | 'stay_exists' | 'concurrent_update' | 'tie'

class ApplyRolledBack extends Error {
  readonly reason: PersistApplyError

  constructor(reason: PersistApplyError) {
    super(reason)
    this.reason = reason
  }
}

/** The beds24_event row of this message; `duplicate` when one existed for (booking, modifiedAt) already. */
interface EventSlot {
  readonly id: string
  readonly duplicate: boolean
  /** Outcome and note as stored (text; compared, never trusted as the union). */
  readonly recorded: { readonly outcome: string; readonly note: string | null }
}

async function insertEvent(db: StaysDb, write: ApplyWrite): Promise<EventSlot> {
  const record = eventRecordOf(write.decision)
  const inserted = (
    await db
      .insert(beds24Event)
      .values({
        id: newId(),
        bookingId: write.bookingId,
        modifiedAt: write.modifiedAt,
        source: write.source,
        receivedAt: write.receivedAt,
        outcome: record.outcome,
        note: record.note,
      })
      .onConflictDoNothing({
        target: [beds24Event.bookingId, beds24Event.modifiedAt],
      })
      .returning({ id: beds24Event.id })
  ).at(0)
  if (inserted !== undefined) {
    return { id: inserted.id, duplicate: false, recorded: record }
  }
  const existing = (
    await db
      .select()
      .from(beds24Event)
      .where(
        and(
          eq(beds24Event.bookingId, write.bookingId),
          eq(beds24Event.modifiedAt, write.modifiedAt),
        ),
      )
  ).at(0)
  // Purged between the insert and this read: treat it as recorded.
  if (existing === undefined) throw new ApplyRolledBack('already_recorded')
  return {
    id: existing.id,
    duplicate: true,
    recorded: { outcome: existing.outcome, note: existing.note },
  }
}

/**
 * A message with an already recorded (booking, modifiedAt): new content (a second change inside the same second)
 * is still applied; a true re-delivery is not. A create/update compares with the stored stay (locked); a skipped
 * message compares its outcome and note with the recorded ones.
 */
async function bringsNewContent(
  db: StaysDb,
  cipher: FieldCipher,
  decision: ApplyDecision,
  recorded: EventSlot['recorded'],
): Promise<boolean> {
  if (decision.kind !== 'create' && decision.kind !== 'update') {
    const record = eventRecordOf(decision)
    return record.outcome !== recorded.outcome || record.note !== recorded.note
  }
  const row = (
    await db
      .select()
      .from(stay)
      .where(eq(stay.beds24BookingId, decision.stay.beds24BookingId))
      .for('update')
  ).at(0)
  return (
    row === undefined ||
    !sameStayContent(factsOf(row, leadNameOf(row, cipher)), decision.stay)
  )
}

/** A same-second message that was applied: its event row now says what this message decided. */
async function updateEventRecord(
  db: StaysDb,
  eventId: string,
  decision: ApplyDecision,
): Promise<void> {
  const record = eventRecordOf(decision)
  await db
    .update(beds24Event)
    .set({ outcome: record.outcome, note: record.note })
    .where(eq(beds24Event.id, eventId))
}

async function writeStay(
  db: StaysDb,
  cipher: FieldCipher,
  decision: ApplyDecision,
): Promise<string | null> {
  if (decision.kind === 'create') {
    const { stay: facts } = decision
    const row = (
      await db
        .insert(stay)
        .values({ id: facts.id, ...applyColumns(facts, cipher) })
        .onConflictDoNothing({ target: stay.beds24BookingId })
        .returning({ id: stay.id })
    ).at(0)
    if (row === undefined) throw new ApplyRolledBack('stay_exists')
    return row.id
  }
  if (decision.kind === 'update') {
    const { stay: facts } = decision
    // Never move a stay back to an older message than the one it already holds.
    const row = (
      await db
        .update(stay)
        .set({
          ...applyColumns(facts, cipher),
          ...keepStoredLeadNameWhenMissing(facts),
        })
        .where(
          and(
            eq(stay.id, facts.id),
            or(
              isNull(stay.beds24ModifiedAt),
              lte(stay.beds24ModifiedAt, facts.beds24ModifiedAt),
            ),
          ),
        )
        .returning({ id: stay.id })
    ).at(0)
    if (row === undefined) throw new ApplyRolledBack('concurrent_update')
    return row.id
  }
  return null
}

/**
 * Records one Beds24 message: the beds24_event row first (the unique (booking, modified_at) index is the race
 * guard), then the stay for a create or update, all-or-nothing. Pass the flow's transaction to add more writes
 * (links, audit) to the same commit; with a plain client it opens its own.
 * Same (booking, modifiedAt) recorded before: only the event row is skipped. A message with other content (two
 * changes in one second, webhook or pull) is still applied; a true re-delivery is `already_recorded`. A skipped
 * message whose outcome differs from the recorded one (e.g. now `black`) is ok with `stayId: null`, so the flow
 * still alerts.
 */
export async function persistApply(
  db: StaysDb,
  cipher: FieldCipher,
  write: ApplyWrite,
): Promise<Result<PersistedApply, PersistApplyError>> {
  try {
    const persisted = await db.transaction(async (tx) => {
      const event = await insertEvent(tx, write)
      if (event.duplicate) {
        const isNew = await bringsNewContent(
          tx,
          cipher,
          write.decision,
          event.recorded,
        )
        if (!isNew) throw new ApplyRolledBack('already_recorded')
        if (write.tie === 'refuse') throw new ApplyRolledBack('tie')
        await updateEventRecord(tx, event.id, write.decision)
      }
      const stayId = await writeStay(tx, cipher, write.decision)
      return { eventId: event.id, stayId }
    })
    return ok(persisted)
  } catch (error) {
    if (error instanceof ApplyRolledBack) return err(error.reason)
    throw error
  }
}

/** Retention (data-model.md): events received before `cutoff` go. Returns the number deleted. */
export async function purgeBeds24EventsBefore(
  db: StaysDb,
  cutoff: Date,
): Promise<number> {
  const deleted = await db
    .delete(beds24Event)
    .where(
      sql`${beds24Event.receivedAt} < ${cutoff.toISOString()}::timestamptz`,
    )
    .returning({ id: beds24Event.id })
  return deleted.length
}

/**
 * Retention purge and erasure (data-model.md, Retention): clears the Beds24 lead name (readable or not) and the OTA
 * reference, and sets `purged_at`, keeping the first purge time. The rest of the stay stays for counts. True when
 * anything changed (a first purge, or a lead name or reference written again since by a late Beds24 update), so a
 * repeated purge is a no-op.
 */
export async function purgeStayPersonalData(
  db: StaysDb,
  id: string,
  at: Date,
): Promise<boolean> {
  return updateStay(
    db,
    id,
    {
      leadNameEnc: null,
      otaReference: null,
      purgedAt: sql`coalesce(${stay.purgedAt}, ${at.toISOString()}::timestamptz)`,
    },
    or(
      isNull(stay.purgedAt),
      sql`${stay.leadNameEnc} is not null`,
      sql`${stay.otaReference} is not null`,
    ),
  )
}

/**
 * A cancelled stay that Beds24 reinstates after its personal data was purged takes check-in again (review L7-03):
 * `purged_at` is cleared so the stay is open and listed. True when it was set. The caller also resets the guest rows
 * and the check-in of the stay (check-in repo), in the same transaction.
 */
export async function clearStayPurge(
  db: StaysDb,
  id: string,
): Promise<boolean> {
  return updateStay(db, id, { purgedAt: null }, isNotNull(stay.purgedAt))
}

// --- Owner actions and other single-column writes -------------------------------------------------------------

type Changed = Result<void, 'not_found'>
const OK_VOID = ok(undefined)

async function updateStay(
  db: StaysDb,
  id: string,
  values: PgUpdateSetSource<typeof stay>,
  extra?: ReturnType<typeof and>,
): Promise<boolean> {
  const rows = await db
    .update(stay)
    .set(values)
    .where(extra === undefined ? eq(stay.id, id) : and(eq(stay.id, id), extra))
    .returning({ id: stay.id })
  return rows.length > 0
}

/**
 * The owner's "did not arrive". Keeps the first time and takes the mark over from Beds24, so a later Beds24
 * "clear" no longer removes it (decision 112).
 */
export async function markNoShow(
  db: StaysDb,
  id: string,
  now: Date,
): Promise<Changed> {
  const changed = await updateStay(db, id, {
    noShowAt: sql`coalesce(${stay.noShowAt}, ${now.toISOString()}::timestamptz)`,
    noShowBy: 'owner',
  })
  return changed ? OK_VOID : err('not_found')
}

/** Undo the owner's own mark. A mark set by Beds24 is Beds24's to clear. */
export async function clearOwnerNoShow(
  db: StaysDb,
  id: string,
): Promise<Result<void, 'not_found' | 'not_owner_mark'>> {
  const changed = await updateStay(
    db,
    id,
    { noShowAt: null, noShowBy: null },
    eq(stay.noShowBy, 'owner'),
  )
  if (changed) return OK_VOID
  const row = (
    await db.select({ id: stay.id }).from(stay).where(eq(stay.id, id))
  ).at(0)
  return err(row === undefined ? 'not_found' : 'not_owner_mark')
}

/** The owner's "left early": a day from arrival to departure, both inclusive. */
export async function markLeftEarly(
  db: StaysDb,
  id: string,
  day: string,
): Promise<Result<void, 'not_found' | 'invalid_day'>> {
  if (!isCalendarDay(day)) return err('invalid_day')
  const changed = await updateStay(
    db,
    id,
    { leftEarlyOn: day },
    and(lte(stay.arrivalOn, day), gte(stay.departureOn, day)),
  )
  if (changed) return OK_VOID
  const row = (
    await db.select({ id: stay.id }).from(stay).where(eq(stay.id, id))
  ).at(0)
  return err(row === undefined ? 'not_found' : 'invalid_day')
}

export async function clearLeftEarly(
  db: StaysDb,
  id: string,
): Promise<Changed> {
  const changed = await updateStay(db, id, { leftEarlyOn: null })
  return changed ? OK_VOID : err('not_found')
}

function isValidOverride(times: StayTimes): boolean {
  const { checkInAt, checkOutAt } = times
  const given = [checkInAt, checkOutAt].filter((t) => t !== null)
  if (given.length === 0) return false
  if (given.some((t) => Number.isNaN(t.getTime()))) return false
  return (
    checkInAt === null ||
    checkOutAt === null ||
    checkOutAt.getTime() > checkInAt.getTime()
  )
}

/**
 * The owner's time override (decision 100): instants for this stay; a side left null falls back to the settings
 * time. Both null is not an override (use clearTimeOverride). Moving the link expiry is the caller's job.
 */
export async function setTimeOverride(
  db: StaysDb,
  id: string,
  times: StayTimes,
): Promise<Result<void, 'not_found' | 'invalid_times'>> {
  if (!isValidOverride(times)) return err('invalid_times')
  const changed = await updateStay(db, id, {
    checkInAt: times.checkInAt,
    checkOutAt: times.checkOutAt,
    timesOverridden: true,
  })
  return changed ? OK_VOID : err('not_found')
}

/** Drops an override: the stored times become the settings times on the booked days again. */
export async function clearTimeOverride(
  db: StaysDb,
  id: string,
  settings: StayTimeSettings,
): Promise<Changed> {
  return db.transaction(async (tx) => {
    const row = (
      await tx
        .select({ arrivalOn: stay.arrivalOn, departureOn: stay.departureOn })
        .from(stay)
        .where(eq(stay.id, id))
        .for('update')
    ).at(0)
    if (row === undefined) return err('not_found')
    await updateStay(tx, id, {
      ...settingsStayTimes(row, settings),
      timesOverridden: false,
    })
    return OK_VOID
  })
}

/**
 * The guest saw the fallback (the door code without a check-in): `fallback_shown_at` is set once and keeps its first
 * time. True when this call set it; false when it was set already or the stay is unknown.
 */
export async function markFallbackShown(
  db: StaysDb,
  id: string,
  at: Date,
): Promise<boolean> {
  return updateStay(
    db,
    id,
    { fallbackShownAt: at },
    isNull(stay.fallbackShownAt),
  )
}

/** Stores the id of the booking's GUESTLINK info item after a write-back; null clears it. */
export async function setLinkItemId(
  db: StaysDb,
  id: string,
  itemId: number | null,
): Promise<Result<void, 'not_found' | 'invalid_item_id'>> {
  if (itemId !== null && !(Number.isSafeInteger(itemId) && itemId > 0)) {
    return err('invalid_item_id')
  }
  const changed = await updateStay(db, id, { beds24LinkItemId: itemId })
  return changed ? OK_VOID : err('not_found')
}
