// The owner's link actions on the stay page (architecture 7.1, "Resend link" / "Replace link"). Both show the link
// with a ready English and Bulgarian message to paste into the platform chat: Auto Actions fire once per booking, so
// Beds24 does not resend by itself. The URL is returned to the owner only, never logged or audited.
//
// Locking (review wave 4, B1/B3/B5): every step runs under the stay's link lock (lockStayLinks), which waits at most
// 5 s; a lock still held then (a Beds24 write in flight) answers `busy`. Resend does all its work in one locked
// transaction, reading the current link and its stored URL under the lock, so it can never hand out or write a link
// that Replace revoked meanwhile. Replace commits the rotation first (short transaction), then writes to Beds24 in a
// second locked transaction that re-checks the new link is still the current one; a failed write is left to the
// 5-minute write-back. Pass a BookingWriter with a short call budget (SHORT_CALL_BUDGET): the lock is held across it.
import { recordAudit } from '#/modules/audit/index.server'
import {
  applyReplacePlan,
  getLinkUrl,
  findCurrentLink,
  lockStayLinks,
} from '#/modules/guest-links/index.server'
import {
  linkState,
  parseGuestOrigin,
  planReplace,
  writeEligibility,
} from '#/modules/guest-links'
import type {
  GuestLinksTx,
  ReplaceApplyError,
} from '#/modules/guest-links/index.server'
import type {
  GuestLinkRecord,
  LinkWriteErrorKind,
  ReplaceError,
  StayForLink,
} from '#/modules/guest-links'
import { getStayRecord, setLinkItemId } from '#/modules/stays/index.server'
import type { StayRecord, StayTimeSettings } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import { hashToken } from '#/platform/crypto/tokens'
import type { AppDb } from '#/platform/db/client'
import { isLockTimeout } from '#/platform/db/lock-timeout'
import { logError, logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { stayForLink, writeLinkToBeds24 } from './link-support'
import type { BookingWriter, LinkWriteOutcome } from './link-support'

export interface LinkAdminSettings {
  /** `links.cutover_on`: before it (or while empty) nothing is written to Beds24. */
  readonly cutoverOn: string | null
  /** `links.grace_days`. */
  readonly graceDays: number
  /** The guest host (`GUEST_ORIGIN`). */
  readonly guestOrigin: string
  readonly stayTimes: StayTimeSettings
}

export interface LinkAdminDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly source: BookingWriter
  readonly now: () => Date
  readonly settings: LinkAdminSettings
  /** How long to wait for the stay's link lock (default LOCK_WAIT_MS, 5 s); tests shorten it. */
  readonly lockWaitMs?: number
}

export interface ReadyMessages {
  readonly en: string
  readonly bg: string
}

/** The chat text the owner pastes. Plain text; the link is the only variable part. */
export function readyMessages(url: string): ReadyMessages {
  return {
    en: `Hello! Here is your personal link for check-in, the door code and the apartment guide: ${url}`,
    bg: `Здравейте! Ето вашия личен линк за регистрация, кода за вратата и указанията за апартамента: ${url}`,
  }
}

interface StayAndLink {
  readonly record: StayRecord
  readonly stay: StayForLink
  readonly link: GuestLinkRecord | null
}

/** Takes the stay's link lock (waits at most 5 s, else throws a lock timeout), then reads the stay and its link. */
async function lockAndLoad(
  tx: GuestLinksTx,
  deps: LinkAdminDeps,
  stayId: string,
): Promise<StayAndLink | null> {
  await lockStayLinks(tx, stayId, deps.lockWaitMs)
  const record = await getStayRecord(tx, deps.cipher, stayId)
  if (record === null) return null
  return {
    record,
    stay: stayForLink(record, deps.settings.stayTimes),
    link: await findCurrentLink(tx, stayId),
  }
}

/** The stay's lock was not free within 5 s: `busy` (the owner tries again). Other errors propagate. */
async function busyOnLockTimeout<TValue, TError>(
  work: () => Promise<Result<TValue, TError>>,
): Promise<Result<TValue, TError | 'busy'>> {
  try {
    return await work()
  } catch (error) {
    if (isLockTimeout(error)) return err('busy')
    throw error
  }
}

/** The write instruction for this link now, or null when it may not be written (cut-over, stay not booked, …). */
function eligibleWrite(
  deps: LinkAdminDeps,
  loaded: StayAndLink,
  link: GuestLinkRecord,
  now: Date,
) {
  const eligibility = writeEligibility({
    stay: loaded.stay,
    link,
    cutoverOn: deps.settings.cutoverOn,
    infoItemId: loaded.record.beds24LinkItemId,
    now,
  })
  return eligibility.eligible ? eligibility.write : null
}

// --- Resend ------------------------------------------------------------------------------------------------------

export type ResendError =
  | 'stay_not_found'
  | 'no_active_link'
  /** Beds24 could not be read (or the write of a not yet written link failed): try again. */
  | 'beds24_unavailable'
  /** The booking has no GUESTLINK item, or it holds another link: use Replace. */
  | 'not_in_beds24'
  | 'not_current_link'

export interface ResentLink {
  readonly url: string
  /** `beds24`: read back from the booking's info item. `app`: not written yet (shadow week, before the cut-over). */
  readonly from: 'beds24' | 'app'
  readonly messages: ReadyMessages
}

/** The guest token in an item text, when it is a link to this app's guest host; else null. */
function tokenIn(text: string, origin: string): string | null {
  const expected = parseGuestOrigin(origin)
  if (!expected.ok) return null
  try {
    const url = new URL(text)
    const prefix = '/s/'
    if (url.origin !== expected.value || !url.pathname.startsWith(prefix)) {
      return null
    }
    return decodeURIComponent(url.pathname.slice(prefix.length))
  } catch {
    return null
  }
}

/** Reads the GUESTLINK item back and checks it holds this link (its token's hash). */
async function readBack(
  tx: AppDb,
  deps: LinkAdminDeps,
  record: StayRecord,
  link: GuestLinkRecord,
): Promise<Result<ResentLink, ResendError>> {
  const read = await deps.source.getBooking(record.beds24BookingId)
  if (!read.ok) return err('beds24_unavailable')
  const item = read.value?.guestLinkItem
  if (item == null) return err('not_in_beds24')
  const token = tokenIn(item.text, deps.settings.guestOrigin)
  if (token === null || hashToken(token) !== link.tokenHash) {
    return err('not_current_link')
  }
  if (item.id !== record.beds24LinkItemId) {
    await setLinkItemId(tx, record.id, item.id)
  }
  return ok({
    url: item.text,
    from: 'beds24',
    messages: readyMessages(item.text),
  })
}

/** A link not written yet: written now when it may be (then read back), else the app's own stored URL. */
async function writeUnwritten(
  tx: AppDb,
  deps: LinkAdminDeps,
  loaded: StayAndLink,
  link: GuestLinkRecord,
  now: Date,
): Promise<Result<ResentLink | 'written', ResendError>> {
  const url = await getLinkUrl(tx, deps.cipher, link.id)
  if (url === null) return err('not_in_beds24')
  const write = eligibleWrite(deps, loaded, link, now)
  if (write === null) {
    return ok({ url, from: 'app', messages: readyMessages(url) })
  }
  const outcome = await writeLinkToBeds24(
    tx,
    deps.source,
    {
      stayId: loaded.record.id,
      bookingId: loaded.record.beds24BookingId,
      link,
      url,
      write,
    },
    now,
  )
  return outcome.kind === 'written' ? ok('written') : err('beds24_unavailable')
}

/** The link to hand out: written now if it may be and is not yet, then read back from Beds24. */
async function linkToResend(
  tx: AppDb,
  deps: LinkAdminDeps,
  loaded: StayAndLink,
  link: GuestLinkRecord,
  now: Date,
): Promise<Result<ResentLink, ResendError>> {
  if (link.writtenAt === null) {
    const written = await writeUnwritten(tx, deps, loaded, link, now)
    if (!written.ok) return written
    if (written.value !== 'written') return ok(written.value)
  }
  const fresh =
    (await getStayRecord(tx, deps.cipher, loaded.record.id)) ?? loaded.record
  return readBack(tx, deps, fresh, link)
}

async function resendUnderLock(
  tx: GuestLinksTx,
  deps: LinkAdminDeps,
  stayId: string,
  now: Date,
): Promise<Result<ResentLink, ResendError>> {
  const loaded = await lockAndLoad(tx, deps, stayId)
  if (loaded === null) return err('stay_not_found')
  const { link } = loaded
  if (link === null || linkState(link, now) !== 'active') {
    return err('no_active_link')
  }
  const result = await linkToResend(tx, deps, loaded, link, now)
  if (result.ok) {
    await recordAudit(tx, {
      actor: 'owner',
      action: 'link_resent',
      subjectType: 'guest_link',
      subjectId: link.id,
      details: { linkId: link.id },
    })
  }
  logInfo('guest_link_resend', {
    stayId,
    linkId: link.id,
    result: result.ok ? result.value.from : result.error,
  })
  return result
}

/**
 * "Resend link": the link does not change. A written link is read back from Beds24. A link not written yet is
 * written now when it may be (and then read back); before the cut-over the app's own stored URL is shown. All under
 * the stay's lock, so the link and URL handed out are the current ones (review B1). A good resend is audited.
 */
export async function resendLink(
  stayId: string,
  deps: LinkAdminDeps,
): Promise<Result<ResentLink, ResendError | 'busy'>> {
  const now = deps.now()
  const result = await busyOnLockTimeout(() =>
    deps.db.transaction((tx) => resendUnderLock(tx, deps, stayId, now)),
  )
  if (!result.ok && result.error === 'busy') {
    logInfo('guest_link_resend', { stayId, result: 'busy' })
  }
  return result
}

// --- Replace -----------------------------------------------------------------------------------------------------

export type ReplaceLinkError =
  'stay_not_found' | 'no_link' | ReplaceError | ReplaceApplyError

export interface ReplacedLink {
  readonly linkId: string
  readonly url: string
  readonly messages: ReadyMessages
  /** Written to Beds24 now; false before the cut-over or after a failure (the 5-minute job retries). */
  readonly written: boolean
  readonly writeError: LinkWriteErrorKind | null
}

async function auditReplace(
  tx: AppDb,
  oldLinkId: string,
  newLinkId: string,
): Promise<void> {
  await recordAudit(tx, {
    actor: 'owner',
    action: 'link_revoked',
    subjectType: 'guest_link',
    subjectId: oldLinkId,
    details: { linkId: oldLinkId, reason: 'rotated' },
  })
  await recordAudit(tx, {
    actor: 'owner',
    action: 'link_replaced',
    subjectType: 'guest_link',
    subjectId: newLinkId,
    details: { linkId: newLinkId, previousLinkId: oldLinkId },
  })
}

type WriteResult = Pick<ReplacedLink, 'written' | 'writeError'>
const NOT_WRITTEN: WriteResult = { written: false, writeError: null }

/**
 * Writes the stay's current link now, under the lock, if it is still `expectedLinkId` (else `not_current_link`: a
 * later Replace won) and may be written (else `skipped`). The URL is the link's own, read under the lock.
 */
async function writeNow(
  tx: GuestLinksTx,
  deps: LinkAdminDeps,
  stayId: string,
  expectedLinkId: string,
  now: Date,
): Promise<LinkWriteOutcome | 'skipped' | 'not_current_link'> {
  const loaded = await lockAndLoad(tx, deps, stayId)
  const link = loaded?.link ?? null
  if (loaded === null || link?.id !== expectedLinkId) return 'not_current_link'
  const write = eligibleWrite(deps, loaded, link, now)
  const url = await getLinkUrl(tx, deps.cipher, link.id)
  if (write === null || url === null) return 'skipped'
  return writeLinkToBeds24(
    tx,
    deps.source,
    { stayId, bookingId: loaded.record.beds24BookingId, link, url, write },
    now,
  )
}

/** Replace's second step: the Beds24 write of the committed new link (same item, never a second one). */
async function writeReplacement(
  deps: LinkAdminDeps,
  stayId: string,
  linkId: string,
  now: Date,
): Promise<WriteResult> {
  try {
    const outcome = await deps.db.transaction((tx) =>
      writeNow(tx, deps, stayId, linkId, now),
    )
    if (typeof outcome === 'string') return NOT_WRITTEN
    return outcome.kind === 'written'
      ? { written: true, writeError: null }
      : { written: false, writeError: outcome.errorKind }
  } catch (error) {
    // The replacement is committed already; the 5-minute write-back writes it.
    logError('guest_link_replace_write_failed', error, { stayId, linkId })
    return NOT_WRITTEN
  }
}

interface Rotated {
  readonly linkId: string
  readonly url: string
}

/** Replace's first step, committed on its own: the old link revoked as rotated, the new one stored, both audited. */
async function rotateUnderLock(
  tx: GuestLinksTx,
  deps: LinkAdminDeps,
  stayId: string,
  now: Date,
): Promise<Result<Rotated, ReplaceLinkError>> {
  const loaded = await lockAndLoad(tx, deps, stayId)
  if (loaded === null) return err('stay_not_found')
  if (loaded.link === null) return err('no_link')
  const plan = planReplace({
    current: loaded.link,
    stay: loaded.stay,
    infoItemId: loaded.record.beds24LinkItemId,
    graceDays: deps.settings.graceDays,
    origin: deps.settings.guestOrigin,
    now,
  })
  if (!plan.ok) return plan
  const created = await applyReplacePlan(tx, deps.cipher, plan.value)
  if (!created.ok) return created
  await auditReplace(tx, loaded.link.id, created.value.id)
  return ok({ linkId: created.value.id, url: plan.value.secret.url })
}

/**
 * "Replace link": a new token; the old link is revoked as `rotated` at once (audited and committed), then the new one
 * is written to the same Beds24 item. A failed write does not undo the replacement (the 5-minute job retries).
 */
export async function replaceLink(
  stayId: string,
  deps: LinkAdminDeps,
): Promise<Result<ReplacedLink, ReplaceLinkError | 'busy'>> {
  const now = deps.now()
  const rotated = await busyOnLockTimeout(() =>
    deps.db.transaction((tx) => rotateUnderLock(tx, deps, stayId, now)),
  )
  if (!rotated.ok) {
    logInfo('guest_link_replace', { stayId, result: rotated.error })
    return rotated
  }
  const { linkId, url } = rotated.value
  const write = await writeReplacement(deps, stayId, linkId, now)
  logInfo('guest_link_replace', {
    stayId,
    result: write.written ? 'written' : 'pending',
  })
  return ok({ linkId, url, messages: readyMessages(url), ...write })
}
