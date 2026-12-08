// The pure core of apply-booking (docs/architecture.md 7.1): given the stored stay (or none) and a Beds24 snapshot,
// decide to ignore it, call it stale, or create/update the stay, and list the changes for flows to act on.
//
// "Already applied" is the repo's call, made from beds24_event (booking id, modifiedTime) before this runs
// (decision 65). Here only a modifiedTime strictly older than the highest one seen for the booking is stale (D17):
// seen means the stored stay or any beds24_event row, ignored ones included, so a late older message cannot bring
// back a booking first seen as cancelled. An equal one is applied again, harmlessly, so a failed apply never
// blocks its own retry or the pull; but a MESSAGE that would move a cancelled stay of that same second back to booked
// is stale (review B2: two messages in one second cannot be ordered; the flow reads Beds24 to settle such a tie). A
// fresh read from Beds24 is the truth of its second and is applied, a reinstatement included (review D4). A
// modifiedTime more than FUTURE_TOLERANCE_MS ahead of now is ignored as `future_time` (B8) and alerts the owner (D3).
// A cancelled booking is never news: it is checked before its property and room (D5).
import { newId } from '#/shared/ids'
import type { BookingSnapshot } from '../booking-source'
import { isNoShow, placeRoom, stayStatusOf } from './beds24-mapping'
import type { RoomMap, StayStatus } from './beds24-mapping'
import { diffStay } from './changes'
import type { StayChange, StayFacts } from './stay-facts'
import { settingsStayTimes } from './times'
import type { StayTimeSettings } from './times'

export { PERSONAL_STAY_FIELDS } from './stay-facts'
export type { StayChange, StayFacts } from './stay-facts'

/**
 * Docs are silent: a booking already cancelled when the app first sees it (e.g. the first pull) is not stored.
 * If it is reinstated later, it arrives as a new booking and is created then.
 */
export const IGNORE_CANCELLED_BEFORE_SEEN = true as boolean

/**
 * Docs are silent (decision 100 covers only setting an override): an override is an instant on the old dates, so
 * a date change drops it and the settings times apply; `dates_changed.timesOverrideDropped` tells the owner.
 */
export const DROP_TIME_OVERRIDE_ON_DATE_CHANGE = true as boolean

/**
 * Open question (docs/research/beds24-api.md, "exact personal fields UNCONFIRMED"): a snapshot without a lead
 * name keeps the stored one rather than wiping it, in case some webhook bodies leave personal data out.
 */
export const KEEP_LEAD_NAME_WHEN_MISSING = true as boolean

export interface ApplyContext {
  readonly propertyId: number // beds24.property_id
  readonly rooms: RoomMap // apartments + beds24.virtual_room_ids
  readonly stayTimes: StayTimeSettings // stay.check_in_time, stay.check_out_time
  readonly now: Date
  /**
   * When the app last wrote this stay's GUESTLINK info item to Beds24 (guest-links `lastLinkWriteAt`), or null.
   * A message from before that write cannot know the item, so its missing GUESTLINK clears nothing (M1).
   */
  readonly guestLinkWrittenAt: Date | null
  /**
   * The snapshot is a fresh read from the Beds24 API (the flow's same-second tie path), not a message: it is the
   * truth of its second, so the same-second "never back from cancelled" guard does not apply (review D4).
   */
  readonly freshRead?: boolean
  /**
   * The stored stay's personal data was purged (`purged_at` set). Unless the snapshot reinstates a cancelled stay, such a
   * stay keeps its purged lead name and OTA reference: a pull that re-applies a booking while an unreadable one holds
   * its cursor must not write them back every run.
   */
  readonly existingPurged?: boolean
}

/**
 * A message whose modifiedTime is further ahead of the apply time than this is not applied (`future_time`): one bad
 * time would otherwise make every real later change stale (review B8). It is recorded, but never counts as "seen".
 */
export const FUTURE_TOLERANCE_MS = 5 * 60_000

export type IgnoreReason =
  | 'black'
  | 'other_property'
  | 'unknown_room'
  | 'cancelled_before_seen'
  | 'future_time'

export type ApplyDecision =
  | {
      readonly kind: 'ignored'
      readonly reason: IgnoreReason
      readonly alertOwner: boolean
    }
  | { readonly kind: 'stale' }
  | {
      readonly kind: 'create' | 'update'
      readonly stay: StayFacts
      readonly changes: ReadonlyArray<StayChange>
    }

/** What the beds24_event row says about this decision (written in the same transaction as the apply). */
export interface EventRecord {
  readonly outcome: 'applied' | 'stale' | 'ignored'
  readonly note: string | null
}

function ignored(reason: IgnoreReason, alertOwner: boolean): ApplyDecision {
  return { kind: 'ignored', reason, alertOwner }
}

/** Older than the stored stay or than any message already recorded for the booking. */
function isStale(
  existing: StayFacts | null,
  snapshot: BookingSnapshot,
  highestSeenModifiedTime: Date | null,
): boolean {
  const at = snapshot.modifiedAt.getTime()
  return [existing?.beds24ModifiedAt, highestSeenModifiedTime].some(
    (seen) => seen != null && at < seen.getTime(),
  )
}

const isFromTheFuture = (snapshot: BookingSnapshot, now: Date): boolean =>
  snapshot.modifiedAt.getTime() > now.getTime() + FUTURE_TOLERANCE_MS

/**
 * Two messages inside one Beds24 second cannot be ordered (review B2): a message that would move a cancelled stay of
 * that same second back to booked is never trusted, whichever came last; the flow reads Beds24 instead. A later
 * second is a real reinstatement, and so is a fresh read of the same second (review D4).
 */
function isTieReinstatement(
  existing: StayFacts | null,
  snapshot: BookingSnapshot,
  freshRead: boolean,
): boolean {
  return (
    !freshRead &&
    existing?.status === 'cancelled' &&
    snapshot.status !== 'cancelled' &&
    snapshot.modifiedAt.getTime() === existing.beds24ModifiedAt.getTime()
  )
}

/** Why a snapshot is not applied at all, or null if it is. */
function skipReason(
  existing: StayFacts | null,
  snapshot: BookingSnapshot,
  context: ApplyContext,
  highestSeenModifiedTime: Date | null,
): ApplyDecision | null {
  if (isFromTheFuture(snapshot, context.now)) {
    return ignored('future_time', true)
  }
  if (
    isStale(existing, snapshot, highestSeenModifiedTime) ||
    isTieReinstatement(existing, snapshot, context.freshRead === true)
  ) {
    return { kind: 'stale' }
  }
  // A cancelled booking is not news (review D5), whatever its property or room: one the app never stored stays
  // unstored, and a stay is cancelled (keeping its room, see nextPlacement).
  if (snapshot.status === 'cancelled') {
    return !existing && IGNORE_CANCELLED_BEFORE_SEEN
      ? ignored('cancelled_before_seen', false)
      : null
  }
  if (snapshot.propertyId !== context.propertyId) {
    return ignored('other_property', true)
  }
  // A stay that turns into an owner block is odd enough to tell the owner about.
  if (snapshot.status === 'black') return ignored('black', existing !== null)
  if (placeRoom(snapshot.roomId, context.rooms).kind === 'unknown_room') {
    return ignored('unknown_room', true)
  }
  return null
}

/**
 * The stay's Beds24 room and apartment. A stay cancelled from another property or an unknown room (only a cancel gets
 * this far from there, review D5) keeps the room and apartment it had, so its door code and link are still found.
 */
function nextPlacement(
  existing: StayFacts | null,
  snapshot: BookingSnapshot,
  context: ApplyContext,
): Pick<StayFacts, 'beds24RoomId' | 'apartmentId'> {
  const placement = placeRoom(snapshot.roomId, context.rooms)
  const isHere =
    snapshot.propertyId === context.propertyId &&
    placement.kind !== 'unknown_room'
  if (existing !== null && !isHere) {
    return {
      beds24RoomId: existing.beds24RoomId,
      apartmentId: existing.apartmentId,
    }
  }
  return {
    beds24RoomId: snapshot.roomId,
    apartmentId: placement.kind === 'apartment' ? placement.apartment.id : null,
  }
}

function nextTimes(
  existing: StayFacts | null,
  snapshot: BookingSnapshot,
  context: ApplyContext,
): Pick<StayFacts, 'checkInAt' | 'checkOutAt' | 'timesOverridden'> {
  const datesChanged =
    existing !== null &&
    (existing.arrivalOn !== snapshot.arrival ||
      existing.departureOn !== snapshot.departure)
  const keepOverride =
    existing?.timesOverridden === true &&
    !(datesChanged && DROP_TIME_OVERRIDE_ON_DATE_CHANGE)
  if (keepOverride) {
    return {
      checkInAt: existing.checkInAt,
      checkOutAt: existing.checkOutAt,
      timesOverridden: true,
    }
  }
  const dates = { arrivalOn: snapshot.arrival, departureOn: snapshot.departure }
  return {
    ...settingsStayTimes(dates, context.stayTimes),
    timesOverridden: false,
  }
}

/**
 * cancelled_at and no_show_at keep their first time. A Beds24 noShow marks the stay unless it is already marked;
 * a Beds24 "clear" removes only a mark Beds24 set, never the owner's own (D17).
 */
function nextMarks(
  existing: StayFacts | null,
  snapshot: BookingSnapshot,
  status: StayStatus,
  now: Date,
): Pick<StayFacts, 'cancelledAt' | 'noShowAt' | 'noShowBy'> {
  const cancelledAt =
    status === 'cancelled' ? (existing?.cancelledAt ?? now) : null
  const mark = {
    noShowAt: existing?.noShowAt ?? null,
    noShowBy: existing?.noShowBy ?? null,
  }
  if (isNoShow(snapshot.subStatus)) {
    return mark.noShowAt === null
      ? { cancelledAt, noShowAt: now, noShowBy: 'beds24' }
      : { cancelledAt, ...mark }
  }
  return mark.noShowBy === 'beds24'
    ? { cancelledAt, noShowAt: null, noShowBy: null }
    : { cancelledAt, ...mark }
}

/**
 * Beds24 is the truth for the GUESTLINK item only when the message carried info items (D17), and its absence
 * counts only in a message changed strictly after the app's last write of the item (M1): an older message,
 * delivered late, was taken before the item existed.
 */
function nextLinkItemId(
  existing: StayFacts | null,
  snapshot: BookingSnapshot,
  guestLinkWrittenAt: Date | null,
): number | null {
  const stored = existing?.beds24LinkItemId ?? null
  if (snapshot.guestLinkItem === undefined) return stored
  if (snapshot.guestLinkItem !== null) return snapshot.guestLinkItem.id
  const knowsTheWrite =
    guestLinkWrittenAt === null ||
    snapshot.modifiedAt.getTime() > guestLinkWrittenAt.getTime()
  return knowsTheWrite ? null : stored
}

/** A purged stay stays purged unless this snapshot brings a cancelled stay back (the `reinstated` change). */
function keepsPurgedData(
  existing: StayFacts | null,
  status: StayStatus,
  context: ApplyContext,
): boolean {
  return (
    existing !== null &&
    context.existingPurged === true &&
    !(existing.status === 'cancelled' && status !== 'cancelled')
  )
}

function nextStay(
  existing: StayFacts | null,
  snapshot: BookingSnapshot,
  status: StayStatus,
  context: ApplyContext,
): StayFacts {
  const keepPurged = keepsPurgedData(existing, status, context)
  const leadName = keepPurged
    ? (existing?.leadName ?? null)
    : (snapshot.leadName ??
      (KEEP_LEAD_NAME_WHEN_MISSING ? (existing?.leadName ?? null) : null))
  return {
    id: existing?.id ?? newId(),
    beds24BookingId: snapshot.bookingId,
    beds24MasterId: snapshot.masterId,
    ...nextPlacement(existing, snapshot, context),
    status,
    beds24Status: snapshot.status,
    beds24SubStatus: snapshot.subStatus,
    channel: snapshot.channel,
    otaReference: keepPurged
      ? (existing?.otaReference ?? null)
      : snapshot.otaReference,
    arrivalOn: snapshot.arrival,
    departureOn: snapshot.departure,
    ...nextTimes(existing, snapshot, context),
    numAdult: snapshot.numAdult,
    numChild: snapshot.numChild,
    leadName,
    ...nextMarks(existing, snapshot, status, context.now),
    beds24ModifiedAt: snapshot.modifiedAt,
    beds24LinkItemId: nextLinkItemId(
      existing,
      snapshot,
      context.guestLinkWrittenAt,
    ),
    lastSyncedAt: context.now,
  }
}

/** A new stay is `created`; one first seen as a no-show says so too, so no flow treats it as an ordinary arrival (L2). */
function createChanges(stay: StayFacts): ReadonlyArray<StayChange> {
  return stay.noShowAt === null
    ? [{ type: 'created' }]
    : [{ type: 'created' }, { type: 'no_show_marked' }]
}

/**
 * Decide what one Beds24 snapshot does to the stay of its booking. Inputs are never mutated.
 * `highestSeenModifiedTime`: the latest `beds24_event.modified_at` for this booking, whatever its outcome, or
 * null when there is none.
 */
export function decideApply(
  existing: StayFacts | null,
  snapshot: BookingSnapshot,
  context: ApplyContext,
  highestSeenModifiedTime: Date | null,
): ApplyDecision {
  const skip = skipReason(existing, snapshot, context, highestSeenModifiedTime)
  if (skip) return skip
  const status = stayStatusOf(snapshot.status)
  // skipReason already ignored `black`, the only status without a stay status.
  if (status === null) return ignored('black', existing !== null)
  const stay = nextStay(existing, snapshot, status, context)
  if (!existing) return { kind: 'create', stay, changes: createChanges(stay) }
  return { kind: 'update', stay, changes: diffStay(existing, stay) }
}

export function eventRecordOf(decision: ApplyDecision): EventRecord {
  switch (decision.kind) {
    case 'create':
    case 'update':
      return { outcome: 'applied', note: null }
    case 'stale':
      return { outcome: 'stale', note: null }
    case 'ignored':
      return { outcome: 'ignored', note: decision.reason }
  }
}
