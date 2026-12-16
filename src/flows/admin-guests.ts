// The owner enters or edits a stay's guests in the stay detail (architecture 7.2 steps 6-7, decision 101's screen).
// The owner's data is checked with the same rules as the guest's ("Save guest"), and the guest is confirmed with
// entry method `owner`. Audited: `guest_entered` (a new guest, or a guest's draft the owner completed) and
// `guest_edited` with the changed field names only (snake_case, audit GUEST_FIELDS), never a value. Afterwards the
// stay's minor flags are re-derived (syncMinorFlags) and, when the lead guest is now confirmed, the check-in completes
// (a released stay completes by the owner, decision 81). Nothing else ЕСТИ-related happens here: the export flow
// re-plans the registration rows (an edit after export becomes a UPD there).
import { recordAudit } from '#/modules/audit/index.server'
import type { GUEST_FIELDS } from '#/modules/audit'
import { IDENTITY_FIELDS, confirmGuest } from '#/modules/check-in'
import {
  addGuest,
  getOrCreateCheckIn,
  listGuests,
  syncMinorFlags,
  updateGuest,
} from '#/modules/check-in/index.server'
import type {
  CheckInRecord,
  GuestRecord,
} from '#/modules/check-in/index.server'
import type {
  ConfirmedGuest,
  FieldError,
  FieldWarning,
  IdentityField,
} from '#/modules/check-in'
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

export interface AdminGuestsDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  /** `checkin.house_rules` version: a not-started check-in still needs the guest's acceptance to complete. */
  readonly currentHouseRulesVersion: number | null
  /** How long to wait for the stay's check-in lock (default LOCK_WAIT_MS, 5 s); then the answer is `busy`. */
  readonly lockWaitMs?: number
}

export type GuestAuditField = (typeof GUEST_FIELDS)[number]

export interface OwnerGuestResult {
  readonly guest: GuestStatusView
  readonly warnings: readonly FieldWarning[]
  /** True when this entry completed the check-in: the caller nudges the reconciler. */
  readonly checkInCompleted: boolean
}
export interface EditedGuestResult extends OwnerGuestResult {
  /** Empty when nothing changed (then nothing was written or audited). */
  readonly changedFields: readonly GuestAuditField[]
}
export type AdminGuestError =
  | { readonly kind: StayGateError }
  | { readonly kind: 'already_in_portal' }
  /** Another write of this stay's check-in held its lock past the wait. */
  | { readonly kind: 'busy' }
  | { readonly kind: 'invalid'; readonly issues: readonly FieldError[] }
  | {
      readonly kind:
        'guest_not_found' | 'guest_purged' | 'lead_exists' | 'too_many_guests'
    }

export interface EnterGuestInput extends OwnDatesInput {
  readonly stayId: string
  readonly isLead: boolean
  readonly identity: unknown
}
export interface EditGuestInput extends OwnDatesInput {
  readonly stayId: string
  readonly guestId: string
  readonly identity: unknown
}

const IDENTITY_AUDIT_FIELDS: Readonly<Record<IdentityField, GuestAuditField>> =
  {
    firstName: 'first_name',
    middleName: 'middle_name',
    lastName: 'last_name',
    birthDate: 'birth_date',
    sex: 'sex',
    citizenship: 'citizenship',
    egn: 'egn',
    documentType: 'document_type',
    documentNumber: 'document_number',
    documentCountry: 'document_country',
    documentIssuedOn: 'document_issued_on',
  }

/** The names of what an edit changes, in a fixed order; compares values here and lets none of them out. */
export function changedGuestFields(
  before: Pick<
    GuestRecord,
    'identity' | 'citizenshipGroup' | 'arrivalOn' | 'departureOn'
  >,
  after: Pick<ConfirmedGuest, 'identity' | 'citizenshipGroup'> & {
    readonly arrivalOn: string | null
    readonly departureOn: string | null
  },
): readonly GuestAuditField[] {
  const identityChanges = IDENTITY_FIELDS.filter(
    (field) => before.identity?.[field] !== after.identity[field],
  ).map((field) => IDENTITY_AUDIT_FIELDS[field])
  const columnChanges: readonly (readonly [boolean, GuestAuditField])[] = [
    [before.citizenshipGroup !== after.citizenshipGroup, 'citizenship_group'],
    [before.arrivalOn !== after.arrivalOn, 'arrival_on'],
    [before.departureOn !== after.departureOn, 'departure_on'],
  ]
  return [
    ...identityChanges,
    ...columnChanges.filter(([changed]) => changed).map(([, name]) => name),
  ]
}

interface Prepared {
  readonly stay: StayRecord
  readonly guests: readonly GuestRecord[]
  readonly confirmed: ConfirmedGuest
}

/** Lock, stay gate, guests, and the rules: everything both actions need before writing. */
async function prepare(
  tx: AppDb,
  input: OwnDatesInput & {
    readonly stayId: string
    readonly identity: unknown
  },
  deps: AdminGuestsDeps,
): Promise<Result<Prepared, AdminGuestError>> {
  await lockStayCheckIn(tx, input.stayId, deps.lockWaitMs)
  const stay = await openStay(tx, deps.cipher, input.stayId, {
    requireBooked: false,
  })
  if (!stay.ok) return err({ kind: stay.error })
  if (stay.value.estiPortalConfirmedAt)
    return err({ kind: 'already_in_portal' })
  const confirmed = confirmGuest(
    input.identity,
    validationContext(stay.value, input, deps.now()),
  )
  if (!confirmed.ok) return err({ kind: 'invalid', issues: confirmed.error })
  const guests = await listGuests(tx, deps.cipher, stay.value.id)
  return ok({ stay: stay.value, guests, confirmed: confirmed.value })
}

/** The bookkeeping after any owner write: minor flags, then completion when ready. */
async function afterOwnerWrite(
  tx: AppDb,
  stay: StayRecord,
  checkIn: CheckInRecord,
  deps: AdminGuestsDeps,
): Promise<boolean> {
  await syncMinorFlags(tx, deps.cipher, {
    id: stay.id,
    arrivalOn: stay.arrivalOn,
  })
  const outcome = await completeIfReady(tx, deps.cipher, checkIn, {
    actor: 'owner',
    currentHouseRulesVersion: deps.currentHouseRulesVersion,
    now: deps.now(),
  })
  return outcome.newlyCompleted
}

async function auditEntered(tx: AppDb, guestId: string): Promise<void> {
  await recordAudit(tx, {
    actor: 'owner',
    action: 'guest_entered',
    subjectType: 'guest',
    subjectId: guestId,
    details: { guestId },
  })
}

async function enterInTx(
  tx: AppDb,
  input: EnterGuestInput,
  deps: AdminGuestsDeps,
): Promise<Result<OwnerGuestResult, AdminGuestError>> {
  const prepared = await prepare(tx, input, deps)
  if (!prepared.ok) return prepared
  const { stay, guests, confirmed } = prepared.value
  const refusal = newGuestRefusal(guests, input.isLead)
  if (refusal !== null) return err({ kind: refusal })
  const checkIn = await getOrCreateCheckIn(tx, stay.id)
  const added = await addGuest(tx, deps.cipher, checkIn, {
    isLead: input.isLead,
    entryMethod: 'owner',
    identity: confirmed.identity,
    isMinor: confirmed.isMinor,
    citizenshipGroup: confirmed.citizenshipGroup,
    arrivalOn: input.arrivalOn ?? null,
    departureOn: input.departureOn ?? null,
  })
  const saved = await updateGuest(
    tx,
    deps.cipher,
    { stayId: stay.id, guestId: added.id },
    { status: 'confirmed' },
  )
  if (saved === null) throw new Error('enterGuest: the new guest vanished')
  await auditEntered(tx, saved.id)
  const checkInCompleted = await afterOwnerWrite(tx, stay, checkIn, deps)
  return ok({
    guest: guestStatusViewOf(saved),
    warnings: confirmed.warnings,
    checkInCompleted,
  })
}

/** The owner enters a guest the guest did not enter (released stays, guests taken on arrival: decision 91). */
export async function enterGuest(
  input: EnterGuestInput,
  deps: AdminGuestsDeps,
): Promise<Result<OwnerGuestResult, AdminGuestError>> {
  const dateIssues = ownDateIssues(input)
  if (dateIssues.length > 0) return err({ kind: 'invalid', issues: dateIssues })
  const result = await busyOnLockTimeout(
    { action: 'enter_guest', stayId: input.stayId },
    { kind: 'busy' },
    () => deps.db.transaction((tx) => enterInTx(tx, input, deps)),
  )
  if (result.ok) {
    logInfo('guest_entered', {
      stayId: input.stayId,
      guestId: result.value.guest.id,
      checkInCompleted: result.value.checkInCompleted,
    })
  }
  return result
}

function editableGuest(
  guests: readonly GuestRecord[],
  guestId: string,
): Result<GuestRecord, AdminGuestError> {
  const found = guests.find((g) => g.id === guestId)
  if (found === undefined) return err({ kind: 'guest_not_found' })
  return found.purgedAt === null ? ok(found) : err({ kind: 'guest_purged' })
}

async function auditEdit(
  tx: AppDb,
  guest: GuestRecord,
  fields: readonly GuestAuditField[],
): Promise<void> {
  if (guest.status === 'draft' || fields.length === 0) {
    await auditEntered(tx, guest.id)
    return
  }
  await recordAudit(tx, {
    actor: 'owner',
    action: 'guest_edited',
    subjectType: 'guest',
    subjectId: guest.id,
    details: { guestId: guest.id, fields: [...fields] },
  })
}

async function editInTx(
  tx: AppDb,
  input: EditGuestInput,
  deps: AdminGuestsDeps,
): Promise<Result<EditedGuestResult, AdminGuestError>> {
  const prepared = await prepare(tx, input, deps)
  if (!prepared.ok) return prepared
  const { stay, guests, confirmed } = prepared.value
  const target = editableGuest(guests, input.guestId)
  if (!target.ok) return target
  const before = target.value
  const own = {
    arrivalOn: input.arrivalOn ?? null,
    departureOn: input.departureOn ?? null,
  }
  const changedFields = changedGuestFields(before, { ...confirmed, ...own })
  const noChange = before.status === 'confirmed' && changedFields.length === 0
  if (noChange) {
    const view = guestStatusViewOf(before)
    return ok({
      guest: view,
      warnings: confirmed.warnings,
      changedFields,
      checkInCompleted: false,
    })
  }
  const saved = await updateGuest(
    tx,
    deps.cipher,
    { stayId: stay.id, guestId: before.id },
    {
      identity: confirmed.identity,
      status: 'confirmed',
      isMinor: confirmed.isMinor,
      citizenshipGroup: confirmed.citizenshipGroup,
      ...own,
      // A draft the owner completes is the owner's entry from now on.
      ...(before.status === 'draft' ? { entryMethod: 'owner' as const } : {}),
    },
  )
  if (saved === null) return err({ kind: 'guest_purged' })
  await auditEdit(tx, before, changedFields)
  const checkIn = await getOrCreateCheckIn(tx, stay.id)
  const checkInCompleted = await afterOwnerWrite(tx, stay, checkIn, deps)
  return ok({
    guest: guestStatusViewOf(saved),
    warnings: confirmed.warnings,
    changedFields,
    checkInCompleted,
  })
}

/** The owner corrects a guest (the guest's own corrections go through the owner, architecture 7.2 step 6). */
export async function editGuest(
  input: EditGuestInput,
  deps: AdminGuestsDeps,
): Promise<Result<EditedGuestResult, AdminGuestError>> {
  const dateIssues = ownDateIssues(input)
  if (dateIssues.length > 0) return err({ kind: 'invalid', issues: dateIssues })
  const result = await busyOnLockTimeout(
    { action: 'edit_guest', stayId: input.stayId },
    { kind: 'busy' },
    () => deps.db.transaction((tx) => editInTx(tx, input, deps)),
  )
  if (result.ok && result.value.changedFields.length > 0) {
    logInfo('guest_edited', {
      stayId: input.stayId,
      guestId: input.guestId,
      fieldCount: result.value.changedFields.length,
    })
  }
  return result
}
