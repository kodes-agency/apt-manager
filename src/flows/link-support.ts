// What the guest-link flows share (apply-booking, write-back-links, link-admin, stay-owner-actions): the stay as the
// link rules see it, "is this stay's door code protected", the expiry step, and one GUESTLINK write to Beds24 with its
// bookkeeping. The caller holds lockStayLinks (or tryLockStayLinks) in `tx` before any of the writes here, and passes a
// BookingWriter with a short call budget (SHORT_CALL_BUDGET): the lock is held for the whole Beds24 call.
import { isStayCodeProtected } from '#/modules/access'
import { loadGrantsForStay } from '#/modules/access/index.server'
import {
  findCurrentLink,
  markWriteFailed,
  markWriteSucceeded,
  setLinkExpiry,
} from '#/modules/guest-links/index.server'
import { planExpiryUpdate, writeErrorKindOf } from '#/modules/guest-links'
import type {
  GuestLinkRecord,
  LinkWriteErrorKind,
  StayForLink,
  WriteInstruction,
} from '#/modules/guest-links'
import { effectiveStayTimes } from '#/modules/stays'
import { setLinkItemId } from '#/modules/stays/index.server'
import type {
  BookingSource,
  LinkChatTarget,
  SourceError,
  StayFacts,
  StayTimeSettings,
} from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logError } from '#/platform/log'

/** The stay as the link rules see it: its status and days, with the EFFECTIVE check-in and check-out. */
export function stayForLink(
  stay: Pick<
    StayFacts,
    | 'id'
    | 'status'
    | 'arrivalOn'
    | 'departureOn'
    | 'checkInAt'
    | 'checkOutAt'
    | 'timesOverridden'
  >,
  times: StayTimeSettings,
): StayForLink {
  const effective = effectiveStayTimes(stay, times)
  return {
    id: stay.id,
    status: stay.status,
    arrivalOn: stay.arrivalOn,
    departureOn: stay.departureOn,
    checkInAt: effective.checkInAt,
    checkOutAt: effective.checkOutAt,
  }
}

/**
 * The stay's door code is protected (architecture 7.3): a door the guest was shown a code for (any of its grants,
 * revoked and replaced ones included) has a grant inside its protection window now. The access module's
 * rule, `isStayCodeProtected`; used by the near-change alert and the held link alike.
 */
export async function isCodeProtected(
  db: AppDb,
  cipher: FieldCipher,
  stayId: string,
  now: Date,
  protectHours: number,
): Promise<boolean> {
  const grants = await loadGrantsForStay(db, cipher, stayId)
  return isStayCodeProtected(grants, now, protectHours)
}

/**
 * Brings the current link's expiry in line with the stay (planExpiryUpdate → setLinkExpiry). True when it moved.
 * A bad `links.grace_days` throws: settings are validated on write, so it is a programming error.
 */
export async function syncLinkExpiry(
  tx: AppDb,
  stay: StayForLink,
  graceDays: number,
): Promise<boolean> {
  const link = await findCurrentLink(tx, stay.id)
  const plan = planExpiryUpdate({ link, stay, graceDays })
  if (!plan.ok) throw new Error(`Link expiry plan failed: ${plan.error}`)
  if (plan.value.action === 'none') return false
  return setLinkExpiry(tx, plan.value.linkId, plan.value.expiresAt)
}

/** The Beds24 calls made under the stay's link lock; give it a short call budget. */
export type BookingWriter = Pick<BookingSource, 'getBooking' | 'writeGuestLink'>

export interface LinkWriteTarget {
  readonly stayId: string
  readonly bookingId: number
  readonly link: GuestLinkRecord
  /** The link to write (the stored encrypted URL, or a just-issued one). Never logged. */
  readonly url: string
  readonly write: WriteInstruction
  readonly chat?: LinkChatTarget
}

export type LinkWriteOutcome =
  | { readonly kind: 'written'; readonly infoItemId: number }
  | {
      readonly kind: 'failed'
      readonly errorKind: LinkWriteErrorKind
      /** The link after the failure was counted (null if it was no longer pending). */
      readonly link: GuestLinkRecord | null
    }

/**
 * An update Beds24 refused may name an item deleted there: read the booking back and store what it says (the item's
 * id, or null so the next write looks up first). A reading without info items changes nothing.
 */
async function refreshItemId(
  tx: AppDb,
  source: BookingWriter,
  target: LinkWriteTarget,
): Promise<void> {
  const read = await source.getBooking(target.bookingId)
  if (!read.ok || read.value === null) return
  const item = read.value.guestLinkItem
  if (item === undefined) return
  await setLinkItemId(tx, target.stayId, item?.id ?? null)
}

async function recordFailure(
  tx: AppDb,
  target: LinkWriteTarget,
  kind: SourceError['kind'],
): Promise<LinkWriteOutcome> {
  const errorKind = writeErrorKindOf(kind)
  const marked = await markWriteFailed(tx, target.link.id, errorKind)
  return { kind: 'failed', errorKind, link: marked.ok ? marked.value : null }
}

/**
 * One GUESTLINK write for a link, recorded in `tx`: success marks the link written (the stored URL is dropped) and
 * stores the item id on the stay; a failure counts a try with its fixed kind (never vendor text).
 */
export async function writeLinkToBeds24(
  tx: AppDb,
  source: BookingWriter,
  target: LinkWriteTarget,
  now: Date,
): Promise<LinkWriteOutcome> {
  // No blind create: without a stored item id the adapter reads the booking and adopts a GUESTLINK item that is
  // there. That is the only look-up: the flow does not read the booking as well.
  const infoItemId =
    target.write.kind === 'update' ? target.write.infoItemId : null
  const written = await source.writeGuestLink({
    bookingId: target.bookingId,
    infoItemId,
    url: target.url,
    ...(target.chat ? { chat: target.chat } : {}),
  })
  if (!written.ok) {
    if (written.error.kind === 'rejected' && infoItemId !== null) {
      await refreshItemId(tx, source, target)
    }
    return recordFailure(tx, target, written.error.kind)
  }
  const marked = await markWriteSucceeded(tx, target.link.id, now)
  if (!marked.ok) {
    logError('guest_link_write_unrecorded', null, { linkId: target.link.id })
  }
  await setLinkItemId(tx, target.stayId, written.value.infoItemId)
  return { kind: 'written', infoItemId: written.value.infoItemId }
}
