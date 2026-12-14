// The 5-minute GUESTLINK write-back (architecture 7.1, "Link write-back"): every unwritten active link of a booked
// stay arriving on or after `links.cutover_on` is written to its Beds24 booking, one stay at a time. Each stay's
// write runs in its own transaction under the stay's link lock, taken with tryLockStayLinks: a stay an owner action
// (Replace) holds is skipped until the next run instead of waiting. The lock is held across the Beds24 call on
// purpose, so Replace and this job never both write one booking's item; give it a source with SHORT_CALL_BUDGET so a
// Beds24 outage holds the lock seconds, not minutes. Links are tried least recently tried first. The run
// stops at the first rate_limited or unauthorized failure (the next links would fail the same way and burn credits),
// after three network failures in a row, and at its deadline (well inside the 5-minute job's lease); the links not
// tried wait for the next run and count as unjudged. A lone network failure counts as a try on its link.
// Returns the "link not written" facts for the alerts step; raises no alert. Logs link and stay ids and fixed kinds
// only.
import {
  findCurrentLink,
  listLinksNeedingWrite,
  tryLockStayLinks,
} from '#/modules/guest-links/index.server'
import { linkFailureSignal, writeEligibility } from '#/modules/guest-links'
import type {
  LinkFailureSignal,
  LinkWriteErrorKind,
  NotEligibleReason,
} from '#/modules/guest-links'
import type { PendingWrite } from '#/modules/guest-links/index.server'
import { getStayRecord } from '#/modules/stays/index.server'
import type {
  StayTimeSettings,
  StayRecord,
  LinkChatTarget,
} from '#/modules/stays'
import { hashToken } from '#/platform/crypto/tokens'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import type { LogFields } from '#/platform/log'
import { stayForLink, writeLinkToBeds24 } from './link-support'
import type { BookingWriter } from './link-support'

/**
 * Links read per run. listLinksNeedingWrite also returns links that are not eligible yet (before the cut-over,
 * pending stays), oldest first, so the limit sits well above what two apartments book ahead.
 */
export const WRITE_BACK_LIST_LIMIT = 500

/** A run stops trying new links after this long (the 5-minute job's lease is 10 minutes). */
export const WRITE_BACK_DEADLINE_MS = 2 * 60_000

export interface WriteBackSettings {
  /** `links.cutover_on`: empty during the shadow week (links are created, none written). */
  readonly cutoverOn: string | null
  /** `stay.check_in_time`, `stay.check_out_time` (effective times for the alert facts). */
  readonly stayTimes: StayTimeSettings
}

export interface WriteBackLinksDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly source: BookingWriter
  readonly now: () => Date
  readonly settings: WriteBackSettings
  /** Absent on deployments where Beds24 supplies the message template. */
  readonly chat?: {
    readonly origin: string | null
    readonly propertyId: number
  }
  readonly limit?: number
  /** Default WRITE_BACK_DEADLINE_MS. */
  readonly deadlineMs?: number
  /** Milliseconds for the deadline (a test seam). Default Date.now. */
  readonly clock?: () => number
}

/** Why a run stopped before it tried every pending link. */
export type WriteBackStopReason =
  'rate_limited' | 'unauthorized' | 'network' | 'deadline'

export interface WriteBackStop {
  readonly reason: WriteBackStopReason
  /** Pending links this run did not try (their stays are in `unjudgedStayIds`). */
  readonly notAttempted: number
}

export interface WriteBackCounts {
  readonly pending: number
  readonly written: number
  readonly failed: number
  readonly skippedLocked: number
  readonly notEligible: number
}

export interface WriteBackResult {
  readonly counts: WriteBackCounts
  /** Links that failed MAX_WRITE_TRIES times or more and should still be written: the alerts step's input. */
  readonly failures: readonly LinkFailureSignal[]
  /** Stays whose link this run could not judge (stay locked, link replaced or stay gone since the list was read). */
  readonly unjudgedStayIds: readonly string[]
  /** The list hit its limit, so links beyond it were not read this run. */
  readonly listFull: boolean
  /** Set only when the run stopped early. */
  readonly stopped?: WriteBackStop
}

type Step =
  | { readonly step: 'written' }
  | {
      readonly step: 'failed'
      readonly kind: LinkWriteErrorKind
      readonly signal: LinkFailureSignal | null
    }
  | { readonly step: 'locked' }
  | {
      readonly step: 'not_eligible'
      readonly reason: NotEligibleReason | 'gone' | 'not_for_chat'
    }
  /** Not tried: the run stopped first. */
  | { readonly step: 'not_attempted' }

/** Never turn the post-checkout grace period into an invitation. Verify the encrypted URL against this stay. */
function chatTarget(
  chat: WriteBackLinksDeps['chat'],
  record: StayRecord,
  pending: PendingWrite,
  checkOutAt: Date | null,
  now: Date,
): LinkChatTarget | 'skip' | undefined {
  if (!chat) return undefined
  if (
    record.noShowAt ||
    record.leftEarlyOn ||
    record.purgedAt ||
    !checkOutAt ||
    checkOutAt <= now
  )
    return 'skip'
  const token = pending.url.split('/s/')[1]
  if (
    !chat.origin ||
    !token ||
    !/^[A-Za-z0-9_-]{43}$/.test(token) ||
    pending.url !== chat.origin + '/s/' + token ||
    hashToken(token) !== pending.link.tokenHash
  )
    return 'skip'
  if (record.channel === 'direct' || record.channel === 'other')
    return undefined
  return {
    propertyId: chat.propertyId,
    roomId: record.beds24RoomId,
    arrival: record.arrivalOn,
    departure: record.departureOn,
    channel: record.channel,
  }
}

/** One link, in its own transaction under the stay's try-lock; the stay and link are read again after the lock. */
function writeOne(
  pending: PendingWrite,
  deps: WriteBackLinksDeps,
  now: Date,
): Promise<Step> {
  const { stayId } = pending.link
  return deps.db.transaction(async (tx): Promise<Step> => {
    if (!(await tryLockStayLinks(tx, stayId))) return { step: 'locked' }
    const link = await findCurrentLink(tx, stayId)
    // The link text never holds the guest's name, so it is not decrypted.
    const record = await getStayRecord(tx, deps.cipher, stayId, {
      decryptName: false,
    })
    // Replaced (or the stay removed) since the list was read.
    if (link?.id !== pending.link.id || record === null) {
      return { step: 'not_eligible', reason: 'gone' }
    }
    const input = {
      stay: stayForLink(record, deps.settings.stayTimes),
      link,
      cutoverOn: deps.settings.cutoverOn,
      infoItemId: record.beds24LinkItemId,
      now,
    }
    const eligibility = writeEligibility(input)
    if (!eligibility.eligible) {
      return { step: 'not_eligible', reason: eligibility.reason }
    }
    const chat = chatTarget(
      deps.chat,
      record,
      pending,
      input.stay.checkOutAt,
      now,
    )
    if (chat === 'skip') return { step: 'not_eligible', reason: 'not_for_chat' }
    const outcome = await writeLinkToBeds24(
      tx,
      deps.source,
      {
        stayId,
        bookingId: record.beds24BookingId,
        link,
        url: pending.url,
        write: eligibility.write,
        ...(chat ? { chat } : {}),
      },
      now,
    )
    if (outcome.kind === 'written') return { step: 'written' }
    const signal =
      outcome.link === null
        ? null
        : linkFailureSignal({ ...input, link: outcome.link })
    return { step: 'failed', kind: outcome.errorKind, signal }
  })
}

function logStep(pending: PendingWrite, step: Step): void {
  const detail: LogFields =
    step.step === 'failed'
      ? { kind: step.kind }
      : step.step === 'not_eligible'
        ? { reason: step.reason }
        : {}
  logInfo('guest_link_write', {
    linkId: pending.link.id,
    stayId: pending.link.stayId,
    result: step.step,
    ...detail,
  })
}

const isUnjudged = (step: Step): boolean =>
  step.step === 'locked' ||
  step.step === 'not_attempted' ||
  (step.step === 'not_eligible' && step.reason === 'gone')

/** One pending link and what this run did with it. */
interface LinkStep {
  readonly pending: PendingWrite
  readonly step: Step
}

function summarise(
  done: readonly LinkStep[],
  limit: number,
  stopReason: WriteBackStopReason | null = null,
): WriteBackResult {
  const steps = done.map((d) => d.step)
  const count = (kind: Step['step']) =>
    steps.filter((s) => s.step === kind).length
  const unjudged = done
    .filter((d) => isUnjudged(d.step))
    .map((d) => d.pending.link.stayId)
  return {
    counts: {
      pending: done.length,
      written: count('written'),
      failed: count('failed'),
      skippedLocked: count('locked'),
      notEligible: count('not_eligible'),
    },
    failures: steps.flatMap((s) =>
      s.step === 'failed' && s.signal !== null ? [s.signal] : [],
    ),
    unjudgedStayIds: [...new Set(unjudged)],
    listFull: done.length >= limit,
    ...(stopReason === null
      ? {}
      : {
          stopped: {
            reason: stopReason,
            notAttempted: count('not_attempted'),
          },
        }),
  }
}

/** Network failures in a row (across different links) after which the run takes Beds24 to be down. */
export const NETWORK_FAILURES_TO_STOP = 3

/**
 * Network failures in a row up to and including this step. Only a Beds24 answer (a write, or another kind of failure)
 * resets the count; a step that made no call (locked, not eligible) leaves it as it was.
 */
function networkRun(step: Step, before: number): number {
  if (step.step === 'failed') return step.kind === 'network' ? before + 1 : 0
  return step.step === 'written' ? 0 : before
}

/**
 * Whether the run stops after this step. rate_limited and unauthorized hit every link the same way, so
 * the first one stops the run. A network failure may be one booking's slow call, so it is only counted on that link;
 * the run stops after NETWORK_FAILURES_TO_STOP of them in a row.
 */
function stopAfter(
  step: Step,
  networkFailures: number,
): WriteBackStopReason | null {
  if (step.step !== 'failed') return null
  const { kind } = step
  if (kind === 'rate_limited' || kind === 'unauthorized') return kind
  return kind === 'network' && networkFailures >= NETWORK_FAILURES_TO_STOP
    ? 'network'
    : null
}

const isCutoverEmpty = (cutoverOn: string | null): boolean =>
  cutoverOn === null || cutoverOn === ''

/** One run. Links are written one after another (one Beds24 booking at a time). */
export async function writeBackLinks(
  deps: WriteBackLinksDeps,
): Promise<WriteBackResult> {
  const now = deps.now()
  const limit = deps.limit ?? WRITE_BACK_LIST_LIMIT
  const pending = await listLinksNeedingWrite(deps.db, deps.cipher, {
    now,
    limit,
  })
  // Shadow week: nothing is eligible, so no transaction and no lock per link.
  if (isCutoverEmpty(deps.settings.cutoverOn)) {
    const skipped: Step = { step: 'not_eligible', reason: 'cutover_not_set' }
    return summarise(
      pending.map((link) => ({ pending: link, step: skipped })),
      limit,
    )
  }
  const { done, stopReason } = await writeInTurn(pending, deps, now)
  const result = summarise(done, limit, stopReason)
  logInfo('guest_link_write_back_done', {
    ...result.counts,
    stopped: result.stopped?.reason ?? 'no',
  })
  return result
}

/** Writes the links one after another until all are tried, a stop kind fails, or the deadline passes. */
async function writeInTurn(
  pending: readonly PendingWrite[],
  deps: WriteBackLinksDeps,
  now: Date,
): Promise<{
  readonly done: readonly LinkStep[]
  readonly stopReason: WriteBackStopReason | null
}> {
  const clock = deps.clock ?? Date.now
  const deadlineMs = deps.deadlineMs ?? WRITE_BACK_DEADLINE_MS
  const startedAt = clock()
  const done: LinkStep[] = []
  let stopReason: WriteBackStopReason | null = null
  let networkFailures = 0
  for (const link of pending) {
    if (stopReason === null && clock() - startedAt >= deadlineMs) {
      stopReason = 'deadline'
    }
    if (stopReason !== null) {
      done.push({ pending: link, step: { step: 'not_attempted' } })
      continue
    }
    const step = await writeOne(link, deps, now)
    logStep(link, step)
    done.push({ pending: link, step })
    networkFailures = networkRun(step, networkFailures)
    stopReason = stopAfter(step, networkFailures)
  }
  return { done, stopReason }
}
