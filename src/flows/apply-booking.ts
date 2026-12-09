// apply-booking (architecture 7.1): one Beds24 snapshot, from the webhook or the pull, applied in ONE transaction:
// the beds24_event row, the stay, the stay's guest link (issue, hold, revoke, unhold, expiry) and the
// `near_stay_changed` alert (the alert and the change commit or roll back together, so a failed raise
// fails the apply and the retry raises it). No network call: the GUESTLINK write-back, the door codes and the alert's
// delivery follow on the next 5-minute run (the one Beds24 read, of a same-second tie, happens outside the
// transaction). The caller turns `alertOwner` / `waitingForApartment` into alerts. Logs ids, kinds and change types
// only.
import { recordAudit } from '#/modules/audit/index.server'
import {
  applyCancelPlan,
  findCurrentLink,
  insertLink,
  lastLinkWriteAt,
  lockStayLinks,
  unholdLink,
} from '#/modules/guest-links/index.server'
import { issueLink, planLinkForStay } from '#/modules/guest-links'
import type { GuestLinksTx } from '#/modules/guest-links/index.server'
import type { LinkStatusPlan, StayForLink } from '#/modules/guest-links'
import { reopenPurgedCheckIn } from '#/modules/check-in/index.server'
import { registeredGuestIds } from '#/modules/registration/index.server'
import {
  clearStayPurge,
  getStayRecord,
  listApartments,
  loadApplyBasis,
  persistApply,
} from '#/modules/stays/index.server'
import { decideApply, isWaitingForApartment } from '#/modules/stays'
import type {
  ApplyBasis,
  Beds24EventSource,
  PersistApplyError,
} from '#/modules/stays/index.server'
import type {
  ApplyDecision,
  BookingSnapshot,
  BookingSource,
  IgnoreReason,
  RoomMap,
  StayChangeType,
  StayFacts,
  StayTimeSettings,
} from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { isLockTimeout } from '#/platform/db/lock-timeout'
import { logError, logInfo } from '#/platform/log'
import type { LogFields } from '#/platform/log'
import { compareDays, sofiaDateOf } from '#/shared/sofia-time'
import { lockStayCheckIn } from './check-in-support'
import { isCodeProtected, stayForLink, syncLinkExpiry } from './link-support'
import { raiseAlertsFrom } from './raise-alerts'
import type { NearStayChangedFact } from './raise-alerts'

/** Settings values the caller reads (settings repo, apartment table, env) and passes in. */
export interface ApplyBookingSettings {
  /** `beds24.property_id`. */
  readonly propertyId: number
  /** The apartment table plus `beds24.virtual_room_ids` (see loadRoomMap). */
  readonly rooms: RoomMap
  /** `stay.check_in_time`, `stay.check_out_time`. */
  readonly stayTimes: StayTimeSettings
  /** `links.grace_days`. */
  readonly graceDays: number
  /** The guest host (`GUEST_ORIGIN`), e.g. https://stay.example.com. */
  readonly guestOrigin: string
  /** `access.protect_hours`: a shown code this close to (or inside) its window holds the link of a cancelled stay. */
  readonly protectHours: number
  /** The admin origin (`BETTER_AUTH_URL`), for the link in the `near_stay_changed` alert. */
  readonly adminOrigin: string
  /** `alerts.link_failure_urgent_hours` (the alert context the alerts module asks for). */
  readonly linkFailureUrgentHours: number
}

export interface ApplyBookingDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly settings: ApplyBookingSettings
  /**
   * Reads the booking from Beds24 when two different messages share one modifiedTime. Null or left out
   * (no Beds24 API configured): such a tie is a `conflict`.
   */
  readonly reader?: Pick<BookingSource, 'getBooking'> | null
  /** How long to wait for the stay's link lock (default LOCK_WAIT_MS, 5 s); tests shorten it. */
  readonly lockWaitMs?: number
}

/** What happened to the stay's link. `issue_failed`: the guest origin setting is invalid (logged). */
export type LinkStep =
  'issued' | 'revoked' | 'held' | 'unheld' | 'none' | 'issue_failed'

export type ApplyBookingOutcome =
  | {
      readonly kind: 'applied'
      readonly stayId: string
      readonly created: boolean
      readonly changes: readonly StayChangeType[]
      readonly link: LinkStep
      readonly expiryMoved: boolean
      /** In the virtual room (761531): the caller raises the urgent "unassigned" alert. */
      readonly waitingForApartment: boolean
      /**
       * The changes of a near stay whose way in was shown (decision 70): the urgent `near_stay_changed` alert of
       * each was raised in the apply's transaction. Empty for other changes and other stays.
       */
      readonly nearShownChanges: readonly NearChangeType[]
    }
  | { readonly kind: 'already_recorded' }
  | { readonly kind: 'stale' }
  | {
      readonly kind: 'ignored'
      readonly reason: IgnoreReason
      readonly alertOwner: boolean
      /** Beds24's booking id (not personal), for the owner alert. */
      readonly bookingId: number
    }
  /**
   * Nothing recorded, the caller retries (webhook 500; the pull fails, or skips a `lock_timeout` booking): a race lost
   * twice, the stay's lock not free within 5 s (a Beds24 write holds it), or a same-second tie whose Beds24 read failed.
   */
  | { readonly kind: 'conflict'; readonly reason: ApplyConflictReason }

/** The changes of a stay the owner must hear about once the guest has seen the way in (decision 70). */
export const NEAR_CHANGE_TYPES = [
  'cancelled',
  'dates_changed',
  'room_moved',
] as const satisfies readonly StayChangeType[]
export type NearChangeType = (typeof NEAR_CHANGE_TYPES)[number]

const isNearChangeType = (type: StayChangeType): type is NearChangeType =>
  (NEAR_CHANGE_TYPES as readonly StayChangeType[]).includes(type)

/** Why an apply ended in a conflict. */
export type ApplyConflictReason =
  'lock_timeout' | 'lost_race' | 'tie_unresolved'

type RetryReason = Exclude<PersistApplyError, 'already_recorded'>

class RetryApply extends Error {
  constructor(readonly reason: RetryReason) {
    super(`apply lost a race: ${reason}`)
  }
}

/** Reads the basis; for a known stay takes its link lock first, then reads again (a waiter sees the winner's write). */
async function lockedBasis(
  tx: GuestLinksTx,
  cipher: FieldCipher,
  bookingId: number,
  lockWaitMs: number | undefined,
): Promise<ApplyBasis> {
  const first = await loadApplyBasis(tx, cipher, bookingId)
  if (first.existing === null) return first
  await lockStayLinks(tx, first.existing.id, lockWaitMs)
  return loadApplyBasis(tx, cipher, bookingId)
}

async function issueNewLink(
  tx: AppDb,
  deps: ApplyBookingDeps,
  stay: StayForLink,
): Promise<LinkStep> {
  const issued = issueLink({
    stayId: stay.id,
    departureOn: stay.departureOn,
    checkOutAt: stay.checkOutAt,
    graceDays: deps.settings.graceDays,
    origin: deps.settings.guestOrigin,
  })
  if (!issued.ok) {
    logError('guest_link_issue_failed', null, {
      stayId: stay.id,
      reason: issued.error,
    })
    return 'issue_failed'
  }
  const inserted = await insertLink(
    tx,
    deps.cipher,
    issued.value.record,
    issued.value.secret,
  )
  return inserted.ok ? 'issued' : 'none'
}

async function runLinkPlan(
  tx: AppDb,
  deps: ApplyBookingDeps,
  plan: LinkStatusPlan,
  stay: StayForLink,
): Promise<LinkStep> {
  switch (plan.action) {
    case 'none':
      return 'none'
    case 'issue':
      return issueNewLink(tx, deps, stay)
    case 'unhold':
      return (await unholdLink(tx, plan.linkId)) ? 'unheld' : 'none'
    case 'revoke_held':
      await applyCancelPlan(tx, plan)
      return 'held'
    case 'revoke': {
      if (!(await applyCancelPlan(tx, plan))) return 'none'
      await recordAudit(tx, {
        actor: 'system',
        action: 'link_revoked',
        subjectType: 'guest_link',
        subjectId: plan.linkId,
        details: { linkId: plan.linkId, reason: plan.reason },
      })
      return 'revoked'
    }
  }
}

/**
 * The guest has seen the way in and it still matters: a door code shown and inside its protection window
 * (`isCodeProtected`, on the grant's own window), or the lockbox fallback shown and the stay (as it was before this
 * change) not yet past its departure day (Sofia).
 */
async function wayInShownNear(
  tx: AppDb,
  deps: ApplyBookingDeps,
  before: StayFacts,
  now: Date,
): Promise<boolean> {
  const { cipher, settings } = deps
  if (await isCodeProtected(tx, cipher, before.id, now, settings.protectHours))
    return true
  const record = await getStayRecord(tx, cipher, before.id)
  return (
    record?.fallbackShownAt != null &&
    compareDays(sofiaDateOf(now), before.departureOn) <= 0
  )
}

/** The cancellation, date change or room move of a near stay whose way in was shown, or nothing. */
async function nearShownChangesOf(
  tx: AppDb,
  deps: ApplyBookingDeps,
  before: StayFacts | null,
  changes: readonly StayChangeType[],
  now: Date,
): Promise<readonly NearChangeType[]> {
  const near = changes.filter(isNearChangeType)
  if (before === null || near.length === 0) return []
  return (await wayInShownNear(tx, deps, before, now)) ? near : []
}

/**
 * A cancelled stay that the retention purge already cleared (7 days after the cancellation) comes back from Beds24:
 * it must take check-in again. Clears `purged_at`, removes the purged guest rows (those an ЕСТИ row
 * refers to stay as non-lead drafts) and starts a completed check-in over, all in the apply's transaction. A stay that
 * was never purged changes nothing. The caller already holds the stay's check-in lock (`attempt` takes it before the
 * stay row is written, see there), so a cancelled stay takes no guest input meanwhile.
 */
async function reopenPurgedStay(tx: AppDb, stayId: string): Promise<void> {
  if (!(await clearStayPurge(tx, stayId))) return
  const reopened = await reopenPurgedCheckIn(
    tx,
    stayId,
    await registeredGuestIds(tx, stayId),
  )
  logInfo('stay_reopened_after_purge', { stayId, ...reopened })
}

/**
 * A reinstatement may reopen a purged check-in, which writes the stay row and then the guest and check-in rows. The
 * purge takes the stay's check-in lock, then the guest rows, then the stay row. So the apply takes the same check-in
 * lock BEFORE it writes the stay row: both transactions then lock in one order (check-in lock, guest rows, stay row)
 * and cannot deadlock, and a purge running at that moment finishes first. Any other change takes no such lock.
 */
async function lockCheckInForReinstatement(
  tx: AppDb,
  decision: ApplyDecision,
): Promise<void> {
  if (decision.kind !== 'update') return
  if (!decision.changes.some((c) => c.type === 'reinstated')) return
  await lockStayCheckIn(tx, decision.stay.id)
}

/**
 * Raises `near_stay_changed` for each change inside the apply's transaction: a failed raise throws and
 * rolls the apply back, so the webhook answers 500 or the pull fails and the next delivery raises it. One open alert
 * per stay and change (the dedupe key).
 */
async function raiseNearChangeAlerts(
  tx: AppDb,
  deps: ApplyBookingDeps,
  stayId: string,
  changes: readonly NearChangeType[],
  now: Date,
): Promise<void> {
  if (changes.length === 0) return
  const facts = changes.map((change): NearStayChangedFact => ({
    kind: 'near_stay_changed',
    stayId,
    change,
  }))
  await raiseAlertsFrom('beds24_changes', facts, {
    db: tx,
    cipher: deps.cipher,
    now: () => now,
    adminOrigin: deps.settings.adminOrigin,
    linkFailureUrgentHours: deps.settings.linkFailureUrgentHours,
  })
}

/** After every create/update: the link that fits the stay's status now, then its expiry. */
async function linkSteps(
  tx: AppDb,
  deps: ApplyBookingDeps,
  facts: StayFacts,
  now: Date,
): Promise<{ readonly link: LinkStep; readonly expiryMoved: boolean }> {
  const { settings } = deps
  const stay = stayForLink(facts, settings.stayTimes)
  const link = await findCurrentLink(tx, stay.id)
  const codeProtected =
    stay.status !== 'confirmed' &&
    link !== null &&
    (await isCodeProtected(
      tx,
      deps.cipher,
      stay.id,
      now,
      settings.protectHours,
    ))
  const plan = planLinkForStay({
    stay,
    link,
    codeProtected,
    graceDays: settings.graceDays,
    now,
  })
  if (!plan.ok) throw new Error(`Link plan failed: ${plan.error}`)
  const step = await runLinkPlan(tx, deps, plan.value, stay)
  const expiryMoved = await syncLinkExpiry(tx, stay, settings.graceDays)
  return { link: step, expiryMoved }
}

function skippedOutcome(
  decision: ApplyDecision,
  snapshot: BookingSnapshot,
): ApplyBookingOutcome {
  if (decision.kind === 'ignored') {
    return {
      kind: 'ignored',
      reason: decision.reason,
      alertOwner: decision.alertOwner,
      bookingId: snapshot.bookingId,
    }
  }
  return { kind: 'stale' }
}

/**
 * How a message whose (booking, modifiedAt) is recorded already with other content is treated (persistApply's
 * `tie`). `refuse` for the message as it arrived: neither body's order is trusted. `apply` for the booking just read
 * from Beds24: it is the authoritative state of that second, even one that moves a cancelled stay back to booked
 * (the same-second guard holds only for a message).
 */
type TieMode = 'refuse' | 'apply'
const TIE = { kind: 'tie' } as const
type AttemptOutcome = ApplyBookingOutcome | typeof TIE

type Basis = Awaited<ReturnType<typeof lockedBasis>>

/** What the booking means for the stay, from the locked basis. */
async function decideFor(
  tx: AppDb,
  deps: ApplyBookingDeps,
  snapshot: BookingSnapshot,
  basis: Basis,
  tie: TieMode,
  now: Date,
): Promise<ApplyDecision> {
  const { settings } = deps
  const guestLinkWrittenAt =
    basis.existing === null
      ? null
      : await lastLinkWriteAt(tx, basis.existing.id)
  return decideApply(
    basis.existing,
    snapshot,
    {
      propertyId: settings.propertyId,
      rooms: settings.rooms,
      stayTimes: settings.stayTimes,
      now,
      guestLinkWrittenAt,
      // The tie path's snapshot is Beds24's own read: the truth of its second, a reinstatement included.
      freshRead: tie === 'apply',
      existingPurged: basis.existingPurged,
    },
    basis.highestSeenModifiedAt,
  )
}

/** The work after a create or update is recorded: reopen a reinstated stay, bring the link and the alerts along. */
async function followUpOf(
  tx: AppDb,
  deps: ApplyBookingDeps,
  decision: ApplyDecision & { readonly kind: 'create' | 'update' },
  basis: Basis,
  now: Date,
): Promise<ApplyBookingOutcome> {
  const changes = decision.changes.map((c) => c.type)
  if (changes.includes('reinstated')) {
    await reopenPurgedStay(tx, decision.stay.id)
  }
  const nearShownChanges = await nearShownChangesOf(
    tx,
    deps,
    basis.existing,
    changes,
    now,
  )
  const steps = await linkSteps(tx, deps, decision.stay, now)
  await raiseNearChangeAlerts(tx, deps, decision.stay.id, nearShownChanges, now)
  return {
    kind: 'applied',
    stayId: decision.stay.id,
    created: decision.kind === 'create',
    changes,
    ...steps,
    waitingForApartment: isWaitingForApartment(decision.stay),
    nearShownChanges,
  }
}

async function attempt(
  snapshot: BookingSnapshot,
  source: Beds24EventSource,
  deps: ApplyBookingDeps,
  tie: TieMode,
): Promise<AttemptOutcome> {
  const now = deps.now()
  return deps.db.transaction(async (tx): Promise<AttemptOutcome> => {
    const basis = await lockedBasis(
      tx,
      deps.cipher,
      snapshot.bookingId,
      deps.lockWaitMs,
    )
    const decision = await decideFor(tx, deps, snapshot, basis, tie, now)
    // The booking read back is older than what is recorded since: nothing to record.
    if (tie === 'apply' && decision.kind === 'stale') return { kind: 'stale' }
    await lockCheckInForReinstatement(tx, decision)
    const persisted = await persistApply(tx, deps.cipher, {
      decision,
      bookingId: snapshot.bookingId,
      modifiedAt: snapshot.modifiedAt,
      source,
      receivedAt: now,
      tie,
    })
    if (!persisted.ok) {
      if (persisted.error === 'already_recorded') {
        return { kind: 'already_recorded' }
      }
      if (persisted.error === 'tie') return TIE
      throw new RetryApply(persisted.error)
    }
    if (decision.kind !== 'create' && decision.kind !== 'update') {
      return skippedOutcome(decision, snapshot)
    }
    return followUpOf(tx, deps, decision, basis, now)
  })
}

/** `detail`: the logged cause (the race's error, or how the tie failed). */
function conflict(
  bookingId: number,
  reason: ApplyConflictReason,
  detail: string = reason,
): ApplyBookingOutcome {
  logInfo('beds24_apply_conflict', { bookingId, reason: detail })
  return { kind: 'conflict', reason }
}

/** One race lost (stay_exists, concurrent_update) is retried from a fresh read; the stay lock's timeout is not. */
async function attemptOrRetry(
  snapshot: BookingSnapshot,
  source: Beds24EventSource,
  deps: ApplyBookingDeps,
  tie: TieMode,
  retriesLeft: number,
): Promise<AttemptOutcome> {
  try {
    return await attempt(snapshot, source, deps, tie)
  } catch (error) {
    if (isLockTimeout(error)) {
      return conflict(snapshot.bookingId, 'lock_timeout')
    }
    if (!(error instanceof RetryApply)) throw error
    if (retriesLeft > 0) {
      return attemptOrRetry(snapshot, source, deps, tie, retriesLeft - 1)
    }
    return conflict(snapshot.bookingId, 'lost_race', error.reason)
  }
}

/**
 * Two different messages in one Beds24 second: read the booking from Beds24, outside any transaction,
 * and apply what it says now. A failed read is a conflict (the webhook answers 500, the pull fails), so the message
 * is tried again later. A booking Beds24 no longer has is treated as stale: nothing to apply.
 */
async function resolveTie(
  snapshot: BookingSnapshot,
  source: Beds24EventSource,
  deps: ApplyBookingDeps,
): Promise<ApplyBookingOutcome> {
  const { bookingId } = snapshot
  if (deps.reader == null) {
    return conflict(bookingId, 'tie_unresolved', 'tie_no_reader')
  }
  const read = await deps.reader.getBooking(bookingId)
  if (!read.ok) {
    logInfo('beds24_tie_read_failed', { bookingId, kind: read.error.kind })
    return conflict(bookingId, 'tie_unresolved', 'tie_read_failed')
  }
  if (read.value === null) {
    logInfo('beds24_tie_booking_gone', { bookingId })
    return { kind: 'stale' }
  }
  logInfo('beds24_tie_resolved_by_read', { bookingId })
  const outcome = await attemptOrRetry(read.value, source, deps, 'apply', 1)
  // persistApply never answers `tie` with tie 'apply'.
  return outcome.kind === 'tie'
    ? conflict(bookingId, 'tie_unresolved', 'tie')
    : outcome
}

/** Logged for a change dated too far ahead: one bad time would otherwise freeze the booking; it is recorded and ignored instead. */
function logFutureTime(snapshot: BookingSnapshot, now: Date): void {
  logInfo('beds24_future_modified_time', {
    bookingId: snapshot.bookingId,
    minutesAhead: Math.round(
      (snapshot.modifiedAt.getTime() - now.getTime()) / 60_000,
    ),
  })
}

function logOutcome(
  snapshot: BookingSnapshot,
  source: Beds24EventSource,
  outcome: ApplyBookingOutcome,
): void {
  const detail: LogFields =
    outcome.kind === 'applied'
      ? { changes: outcome.changes.join(','), link: outcome.link }
      : outcome.kind === 'ignored'
        ? { reason: outcome.reason }
        : {}
  logInfo('beds24_booking_applied', {
    bookingId: snapshot.bookingId,
    source,
    outcome: outcome.kind,
    ...detail,
  })
}

/** The room map for decideApply: every apartment (the stays module's reader) plus `beds24.virtual_room_ids`. */
export async function loadRoomMap(
  db: AppDb,
  virtualRoomIds: readonly number[],
): Promise<RoomMap> {
  const apartments = await listApartments(db)
  return {
    apartments: apartments.map((a) => ({
      id: a.id,
      code: a.code,
      beds24RoomId: a.beds24RoomId,
    })),
    virtualRoomIds: [...virtualRoomIds],
  }
}

/**
 * Applies one Beds24 snapshot. A lost race (stay_exists, concurrent_update) is retried once from a fresh read; the
 * stay's lock not free within LOCK_WAIT_MS (5 s) is a `conflict`; a second message inside an already recorded Beds24
 * second is resolved by reading the booking (resolveTie). Unexpected errors propagate (nothing is recorded, so the
 * webhook answers 500 and Beds24 or the pull tries again).
 */
export async function applyBooking(
  snapshot: BookingSnapshot,
  source: Beds24EventSource,
  deps: ApplyBookingDeps,
): Promise<ApplyBookingOutcome> {
  const first = await attemptOrRetry(snapshot, source, deps, 'refuse', 1)
  const outcome =
    first.kind === 'tie' ? await resolveTie(snapshot, source, deps) : first
  if (outcome.kind === 'ignored' && outcome.reason === 'future_time') {
    logFutureTime(snapshot, deps.now())
  }
  logOutcome(snapshot, source, outcome)
  return outcome
}
