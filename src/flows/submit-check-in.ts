// The guest-side check-in steps (architecture 7.2, product spec 3.2), one function per step for the guest pages'
// server functions. The guest-link middleware has already resolved the token to `stayId`.
// - start: get or create the check-in; the page gets statuses, counts and guests' names, never document data or ЕГН.
// - save a guest: each guest is saved, encrypted, as soon as it is added (decision 92), as a draft.
// - confirm a guest ("Save guest"): the full rules; only a draft can be confirmed here (corrections go through the
//   owner, step 6).
// - accept the house rules (decisions 71, 89), confirm the privacy notice (decision 119: not a condition).
// - submit: completes the check-in once the lead guest is confirmed and the rules accepted (decision 81). The door
//   code follows from the reconciler (the caller nudges it when `newlyCompleted`); the chat message is sent by
//   send-code-message; ЕСТИ rows are planned by the export flow.
// Problems come back as { field, code } only, never the value submitted. Logs carry ids and kinds only.
import { recordAudit } from '#/modules/audit/index.server'
import {
  acceptHouseRules,
  addGuest,
  confirmPrivacy,
  getOrCreateCheckIn,
  listGuests,
  updateGuest,
} from '#/modules/check-in/index.server'
import {
  assessGuest,
  confirmGuest,
  guestCountStatus,
  parseIdentity,
} from '#/modules/check-in'
import type {
  CheckInLocale,
  CompletionBlocker,
  FieldError,
  FieldWarning,
  GuestCountStatus,
  Identity,
} from '#/modules/check-in'
import type {
  CheckInRecord,
  GuestRecord,
} from '#/modules/check-in/index.server'
import type { StayRecord } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import {
  busyOnLockTimeout,
  completeIfReady,
  guestStatusViewOf,
  lockStayCheckIn,
  newGuestRefusal,
  openStay,
  ownDateIssues,
  validationContext,
} from './check-in-support'
import type {
  GuestStatusView,
  OwnDatesInput,
  StayGateError,
} from './check-in-support'

export { MAX_GUESTS_PER_STAY } from './check-in-support'
export type { GuestStatusView } from './check-in-support'

export interface SubmitCheckInDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  /** `checkin.house_rules` version from the settings; null while the owner has written none. */
  readonly currentHouseRulesVersion: number | null
  /** How long a step waits for the stay's check-in lock (default LOCK_WAIT_MS, 5 s); then the answer is `busy`. */
  readonly lockWaitMs?: number
}

/** How a guest filled in their card through the link; `owner` is the admin's alone. */
export type GuestSideEntryMethod = 'typed' | 'scanned'
const GUEST_SIDE_METHODS: readonly string[] = ['typed', 'scanned']

type GateError = { readonly kind: StayGateError }
/**
 * The stay's check-in lock stayed taken past its wait (the owner or another phone writing the same stay): nothing was
 * written, and the page says "busy, try again in a moment" and keeps what the guest typed.
 */
type Busy = { readonly kind: 'busy' }
const BUSY: Busy = { kind: 'busy' }
type Invalid = {
  readonly kind: 'invalid'
  readonly issues: readonly FieldError[]
}

// --- start ---------------------------------------------------------------------------------------------------

export interface GuestNames {
  readonly firstName: string | null
  readonly middleName: string | null
  readonly lastName: string | null
}
/** A guest on the guest page: names to recognise the card by, never birth date, ЕГН or document data. */
export interface GuestView extends GuestStatusView {
  readonly names: GuestNames | null
}
export interface CheckInView {
  readonly checkInId: string
  readonly status: CheckInRecord['status']
  readonly locale: CheckInLocale | null
  readonly houseRulesAcceptedVersion: number | null
  readonly privacyConfirmed: boolean
  readonly guests: readonly GuestView[]
  readonly counts: GuestCountStatus
}

function namesOf(identity: Identity | null): GuestNames | null {
  if (identity === null) return null
  return {
    firstName: identity.firstName ?? null,
    middleName: identity.middleName ?? null,
    lastName: identity.lastName ?? null,
  }
}

function checkInViewOf(
  stay: StayRecord,
  checkIn: CheckInRecord,
  guests: readonly GuestRecord[],
): CheckInView {
  return {
    checkInId: checkIn.id,
    status: checkIn.status,
    locale: checkIn.locale,
    houseRulesAcceptedVersion: checkIn.houseRulesVersion,
    privacyConfirmed: checkIn.privacyConfirmedAt !== null,
    guests: guests.map((g) => ({
      ...guestStatusViewOf(g),
      names: namesOf(g.identity),
    })),
    counts: guestCountStatus(guests, stay),
  }
}

/** Opens the check-in page: the check-in is created (with the page language) on the first visit. */
export async function startCheckIn(
  input: { readonly stayId: string; readonly locale?: CheckInLocale },
  deps: SubmitCheckInDeps,
): Promise<Result<CheckInView, GateError>> {
  return deps.db.transaction(
    async (tx): Promise<Result<CheckInView, GateError>> => {
      const stay = await openStay(tx, deps.cipher, input.stayId, {
        requireBooked: true,
      })
      if (!stay.ok) return err({ kind: stay.error })
      const checkIn = await getOrCreateCheckIn(
        tx,
        stay.value.id,
        input.locale === undefined ? {} : { locale: input.locale },
      )
      const guests = await listGuests(tx, deps.cipher, stay.value.id)
      return ok(checkInViewOf(stay.value, checkIn, guests))
    },
  )
}

// --- save a guest (draft) ------------------------------------------------------------------------------------

export interface SaveGuestInput extends OwnDatesInput {
  readonly stayId: string
  /** Absent: a new guest. Present: a draft of this stay, saved again as the guest types. */
  readonly guestId?: string
  /** Only for a new guest; one lead per stay. */
  readonly isLead?: boolean
  readonly entryMethod: GuestSideEntryMethod
  /** The card as the page sends it; parsed here, never trusted. */
  readonly identity: unknown
}
export interface SavedGuest {
  readonly guest: GuestStatusView
  /** What "Save guest" would refuse now: shown as hints while typing. */
  readonly errors: readonly FieldError[]
  readonly warnings: readonly FieldWarning[]
}
export type SaveGuestError =
  | GateError
  | Invalid
  | Busy
  | {
      readonly kind:
        | 'guest_not_found'
        | 'guest_confirmed'
        | 'lead_exists'
        | 'too_many_guests'
    }

function entryMethodIssues(method: unknown): readonly FieldError[] {
  return typeof method === 'string' && GUEST_SIDE_METHODS.includes(method)
    ? []
    : [{ field: 'identity', code: 'entry_method_invalid' }]
}

/** The draft this call may change, or why not: unknown, of another stay, purged, or already confirmed. */
function editableDraft(
  guests: readonly GuestRecord[],
  guestId: string,
): Result<GuestRecord, 'guest_not_found' | 'guest_confirmed'> {
  const found = guests.find((g) => g.id === guestId)
  if (found === undefined || found.purgedAt !== null)
    return err('guest_not_found')
  return found.status === 'confirmed' ? err('guest_confirmed') : ok(found)
}

async function saveDraftInTx(
  tx: AppDb,
  input: SaveGuestInput,
  identity: Identity,
  deps: SubmitCheckInDeps,
): Promise<Result<SavedGuest, SaveGuestError>> {
  await lockStayCheckIn(tx, input.stayId, deps.lockWaitMs)
  const stay = await openStay(tx, deps.cipher, input.stayId, {
    requireBooked: true,
  })
  if (!stay.ok) return err({ kind: stay.error })
  const checkIn = await getOrCreateCheckIn(tx, stay.value.id)
  const guests = await listGuests(tx, deps.cipher, stay.value.id)
  const assessment = assessGuest(
    identity,
    validationContext(stay.value, input, deps.now()),
  )
  const columns = {
    identity,
    entryMethod: input.entryMethod,
    citizenshipGroup: assessment.citizenshipGroup,
    isMinor: assessment.isMinor,
    arrivalOn: input.arrivalOn ?? null,
    departureOn: input.departureOn ?? null,
  }
  let saved: GuestRecord | null
  if (input.guestId === undefined) {
    const refusal = newGuestRefusal(guests, input.isLead === true)
    if (refusal !== null) return err({ kind: refusal })
    saved = await addGuest(tx, deps.cipher, checkIn, {
      ...columns,
      isLead: input.isLead === true,
    })
  } else {
    const draft = editableDraft(guests, input.guestId)
    if (!draft.ok) return err({ kind: draft.error })
    saved = await updateGuest(
      tx,
      deps.cipher,
      { stayId: stay.value.id, guestId: draft.value.id },
      columns,
    )
  }
  if (saved === null) return err({ kind: 'guest_not_found' })
  return ok({
    guest: guestStatusViewOf(saved),
    errors: assessment.errors,
    warnings: assessment.warnings,
  })
}

/** Saves a guest as a draft (decision 92). Structurally invalid input is refused and nothing is written. */
export async function saveGuestDraft(
  input: SaveGuestInput,
  deps: SubmitCheckInDeps,
): Promise<Result<SavedGuest, SaveGuestError>> {
  const issues = [
    ...entryMethodIssues(input.entryMethod),
    ...ownDateIssues(input),
  ]
  if (issues.length > 0) return err({ kind: 'invalid', issues })
  const parsed = parseIdentity(input.identity)
  if (!parsed.ok) return err({ kind: 'invalid', issues: parsed.error })
  const result = await busyOnLockTimeout<SavedGuest, SaveGuestError>(
    { action: 'guest_draft_save', stayId: input.stayId },
    BUSY,
    () =>
      deps.db.transaction((tx) => saveDraftInTx(tx, input, parsed.value, deps)),
  )
  if (result.ok) {
    logInfo('guest_draft_saved', {
      stayId: input.stayId,
      guestId: result.value.guest.id,
    })
  }
  return result
}

// --- read a draft back ---------------------------------------------------------------------------------------

export interface GuestDraftView {
  readonly identity: Identity
  readonly arrivalOn: string | null
  readonly departureOn: string | null
}
export type ReadDraftError =
  GateError | { readonly kind: 'guest_not_found' | 'guest_confirmed' }

/**
 * A draft of this stay as the guest typed it, so a reload or a return through the link loses nothing (decision 92).
 * Only drafts: a confirmed guest's ID data is never shown again (product spec 3.1, 3.2). Not logged, nothing returned
 * for another stay's guest.
 */
export async function readGuestDraft(
  input: { readonly stayId: string; readonly guestId: string },
  deps: SubmitCheckInDeps,
): Promise<Result<GuestDraftView, ReadDraftError>> {
  const stay = await openStay(deps.db, deps.cipher, input.stayId, {
    requireBooked: true,
  })
  if (!stay.ok) return err({ kind: stay.error })
  const draft = editableDraft(
    await listGuests(deps.db, deps.cipher, stay.value.id),
    input.guestId,
  )
  if (!draft.ok) return err({ kind: draft.error })
  return ok({
    identity: draft.value.identity ?? {},
    arrivalOn: draft.value.arrivalOn,
    departureOn: draft.value.departureOn,
  })
}

// --- confirm a guest ("Save guest") --------------------------------------------------------------------------

export interface ConfirmGuestInput extends OwnDatesInput {
  readonly stayId: string
  readonly guestId: string
  readonly identity: unknown
  /** Set when the card was filled from a scan after the draft was first saved. */
  readonly entryMethod?: GuestSideEntryMethod
}
export interface ConfirmedGuestView {
  readonly guest: GuestStatusView
  readonly warnings: readonly FieldWarning[]
}
export type ConfirmGuestError =
  | GateError
  | Invalid
  | Busy
  | { readonly kind: 'guest_not_found' | 'guest_confirmed' }

async function confirmInTx(
  tx: AppDb,
  input: ConfirmGuestInput,
  deps: SubmitCheckInDeps,
): Promise<Result<ConfirmedGuestView, ConfirmGuestError>> {
  await lockStayCheckIn(tx, input.stayId, deps.lockWaitMs)
  const stay = await openStay(tx, deps.cipher, input.stayId, {
    requireBooked: true,
  })
  if (!stay.ok) return err({ kind: stay.error })
  const draft = editableDraft(
    await listGuests(tx, deps.cipher, stay.value.id),
    input.guestId,
  )
  if (!draft.ok) return err({ kind: draft.error })
  const confirmed = confirmGuest(
    input.identity,
    validationContext(stay.value, input, deps.now()),
  )
  if (!confirmed.ok) return err({ kind: 'invalid', issues: confirmed.error })
  const { identity, isMinor, citizenshipGroup, warnings } = confirmed.value
  const saved = await updateGuest(
    tx,
    deps.cipher,
    { stayId: stay.value.id, guestId: draft.value.id },
    {
      identity,
      status: 'confirmed',
      isMinor,
      citizenshipGroup,
      arrivalOn: input.arrivalOn ?? null,
      departureOn: input.departureOn ?? null,
      ...(input.entryMethod === undefined
        ? {}
        : { entryMethod: input.entryMethod }),
    },
  )
  if (saved === null) return err({ kind: 'guest_not_found' })
  return ok({ guest: guestStatusViewOf(saved), warnings })
}

/** "Save guest": the draft becomes confirmed only when the rules pass; warnings do not block. */
export async function confirmCheckInGuest(
  input: ConfirmGuestInput,
  deps: SubmitCheckInDeps,
): Promise<Result<ConfirmedGuestView, ConfirmGuestError>> {
  const issues = [
    ...(input.entryMethod === undefined
      ? []
      : entryMethodIssues(input.entryMethod)),
    ...ownDateIssues(input),
  ]
  if (issues.length > 0) return err({ kind: 'invalid', issues })
  const result = await busyOnLockTimeout<ConfirmedGuestView, ConfirmGuestError>(
    { action: 'guest_confirm', stayId: input.stayId },
    BUSY,
    () => deps.db.transaction((tx) => confirmInTx(tx, input, deps)),
  )
  if (result.ok)
    logInfo('guest_confirmed', { stayId: input.stayId, guestId: input.guestId })
  return result
}

// --- house rules and privacy ---------------------------------------------------------------------------------

export type AcceptHouseRulesError =
  | GateError
  | Busy
  | { readonly kind: 'no_house_rules' }
  | { readonly kind: 'house_rules_changed'; readonly currentVersion: number }

/**
 * Records that the guest accepted `version`, the one the page showed. A version the owner has replaced since is
 * refused, so the page shows the current text again. Accepting the same version twice keeps the first time.
 */
export async function acceptCheckInHouseRules(
  input: { readonly stayId: string; readonly version: number },
  deps: SubmitCheckInDeps,
): Promise<Result<{ readonly version: number }, AcceptHouseRulesError>> {
  const current = deps.currentHouseRulesVersion
  if (current === null) return err({ kind: 'no_house_rules' })
  if (input.version !== current)
    return err({ kind: 'house_rules_changed', currentVersion: current })
  return busyOnLockTimeout<{ readonly version: number }, AcceptHouseRulesError>(
    { action: 'house_rules_accept', stayId: input.stayId },
    BUSY,
    () => acceptInTx(input.stayId, current, deps),
  )
}

function acceptInTx(
  stayId: string,
  current: number,
  deps: SubmitCheckInDeps,
): Promise<Result<{ readonly version: number }, AcceptHouseRulesError>> {
  return deps.db.transaction(
    async (
      tx,
    ): Promise<Result<{ readonly version: number }, AcceptHouseRulesError>> => {
      await lockStayCheckIn(tx, stayId, deps.lockWaitMs)
      const stay = await openStay(tx, deps.cipher, stayId, {
        requireBooked: true,
      })
      if (!stay.ok) return err({ kind: stay.error })
      const checkIn = await getOrCreateCheckIn(tx, stay.value.id)
      if (checkIn.houseRulesVersion === current) return ok({ version: current })
      await acceptHouseRules(tx, checkIn.id, {
        version: current,
        at: deps.now(),
      })
      await recordAudit(tx, {
        actor: 'guest',
        action: 'house_rules_accepted',
        subjectType: 'stay',
        subjectId: stay.value.id,
        details: { version: current },
      })
      return ok({ version: current })
    },
  )
}

/** The lead guest confirms the other guests were told about the privacy notice. Not audited (no action for it). */
export async function confirmCheckInPrivacy(
  input: { readonly stayId: string },
  deps: SubmitCheckInDeps,
): Promise<Result<{ readonly confirmedAt: Date }, GateError>> {
  return deps.db.transaction(
    async (tx): Promise<Result<{ readonly confirmedAt: Date }, GateError>> => {
      const stay = await openStay(tx, deps.cipher, input.stayId, {
        requireBooked: true,
      })
      if (!stay.ok) return err({ kind: stay.error })
      const checkIn = await getOrCreateCheckIn(tx, stay.value.id)
      if (checkIn.privacyConfirmedAt !== null)
        return ok({ confirmedAt: checkIn.privacyConfirmedAt })
      const at = deps.now()
      await confirmPrivacy(tx, checkIn.id, at)
      return ok({ confirmedAt: at })
    },
  )
}

// --- submit --------------------------------------------------------------------------------------------------

export interface SubmittedCheckIn {
  readonly status: 'completed'
  /** True for the submit that completed it: the caller then nudges the reconciler for this stay. */
  readonly newlyCompleted: boolean
}
export type SubmitCheckInError =
  | GateError
  | Busy
  | {
      readonly kind: 'blocked'
      readonly blockers: readonly CompletionBlocker[]
    }

/** Submit: completes the check-in when the lead guest is confirmed and the current house rules accepted. */
export async function submitCheckIn(
  input: { readonly stayId: string },
  deps: SubmitCheckInDeps,
): Promise<Result<SubmittedCheckIn, SubmitCheckInError>> {
  const result = await busyOnLockTimeout<SubmittedCheckIn, SubmitCheckInError>(
    { action: 'check_in_submit', stayId: input.stayId },
    BUSY,
    () => submitInTx(input.stayId, deps),
  )
  if (result.ok && result.value.newlyCompleted) {
    logInfo('check_in_completed', { stayId: input.stayId })
  }
  return result
}

function submitInTx(
  stayId: string,
  deps: SubmitCheckInDeps,
): Promise<Result<SubmittedCheckIn, SubmitCheckInError>> {
  return deps.db.transaction(
    async (tx): Promise<Result<SubmittedCheckIn, SubmitCheckInError>> => {
      await lockStayCheckIn(tx, stayId, deps.lockWaitMs)
      const stay = await openStay(tx, deps.cipher, stayId, {
        requireBooked: true,
      })
      if (!stay.ok) return err({ kind: stay.error })
      const checkIn = await getOrCreateCheckIn(tx, stay.value.id)
      const outcome = await completeIfReady(tx, deps.cipher, checkIn, {
        actor: 'guest',
        currentHouseRulesVersion: deps.currentHouseRulesVersion,
        now: deps.now(),
      })
      if (outcome.blockers.length > 0)
        return err({ kind: 'blocked', blockers: outcome.blockers })
      return ok({ status: 'completed', newlyCompleted: outcome.newlyCompleted })
    },
  )
}
