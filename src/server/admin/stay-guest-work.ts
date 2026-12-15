// The owner's guest actions on a stay: enter or edit a guest (checked with the same rules as the guest's own form)
// and "Erase guest data now" (decision 101). Each answers an ActionResult; a refused guest form names each field the
// rules refused, never its value. stay-actions.ts wraps each one in a POST admin server function.
import { editGuest, enterGuest } from '#/flows/admin-guests'
import type { AdminGuestError } from '#/flows/admin-guests'
import { eraseGuestData } from '#/flows/erase-guest-data'
import { readRetentionSettings } from '#/flows/flow-settings'
import type { AppServices } from '#/flows/services'
import type { FieldError, FieldErrorCode } from '#/modules/check-in'
import { getSetting } from '#/modules/settings/index.server'
import { done, refused, wordsFor } from './action-result'
import type { ActionResult } from './action-result'

/** The word the owner types to confirm "Erase guest data now". */
export const ERASE_CONFIRMATION = 'ERASE'

export interface GuestFormInput {
  readonly identity: Readonly<Record<string, string>>
  readonly arrivalOn: string | null
  readonly departureOn: string | null
}

const FIELD_LABELS: Readonly<Record<FieldError['field'], string>> = {
  firstName: 'First name',
  middleName: 'Middle name',
  lastName: 'Last name',
  birthDate: 'Date of birth',
  sex: 'Sex',
  citizenship: 'Citizenship',
  egn: 'ЕГН',
  documentType: 'Document type',
  documentNumber: 'Document number',
  documentCountry: 'Document country',
  documentIssuedOn: 'Date of issue',
  arrivalOn: 'Own arrival day',
  departureOn: 'Own departure day',
  identity: 'Guest',
}

// Keyed by the check-in rules' error codes, so a new code fails to compile here until it has its words.
const FIELD_ERROR_WORDS: Readonly<Record<FieldErrorCode, string>> = {
  invalid: 'is not valid',
  required: 'is required',
  not_allowed: 'is not asked for this guest; leave it empty',
  date_invalid: 'is not a real date',
  name_too_long: 'is too long',
  name_not_cyrillic: 'must be in Cyrillic for a Bulgarian citizen',
  name_not_latin: 'must be in Latin letters as printed',
  sex_invalid: 'is not one of the choices',
  country_invalid: 'is not a known country',
  egn_invalid: 'must be 10 digits',
  document_type_invalid: 'is not a known document type',
  document_number_invalid: 'may hold only letters A–Z and digits',
  document_number_too_long: 'is too long (20 characters at most)',
  birth_date_in_future: 'is in the future',
  issued_on_in_future: 'is in the future',
  issued_before_birth: 'is before the date of birth',
  arrival_before_stay: 'is before the stay',
  arrival_after_stay: 'is after the stay',
  departure_before_stay: 'is before the stay',
  departure_after_stay: 'is after the stay',
  departure_not_after_arrival: 'must be after the arrival day',
  entry_method_invalid: 'was entered in a way the form does not know',
}

/** "Date of issue is required": the field's label and the rule, never the value. */
export function fieldErrorWords(error: FieldError): {
  readonly field: string
  readonly message: string
} {
  const label = FIELD_LABELS[error.field]
  return {
    field: error.field,
    message: `${label} ${FIELD_ERROR_WORDS[error.code]}.`,
  }
}

function guestRefusal(error: AdminGuestError): ActionResult {
  if (error.kind === 'invalid')
    return {
      ok: false,
      message: 'Some fields need a fix.',
      fieldErrors: error.issues.map(fieldErrorWords),
    }
  return refused(
    wordsFor(error.kind, {
      not_booked: 'Guests can be entered only for a booked stay.',
      already_in_portal:
        'This stay was registered directly in ЕСТИ. Undo that confirmation before entering guests here.',
      stay_purged: 'This stay’s guest data has been erased.',
      guest_not_found: 'That guest is not part of this stay. Reload the page.',
      guest_purged: 'That guest’s data has been erased.',
      lead_exists: 'This stay already has a lead guest.',
      too_many_guests: 'This stay already has every booked guest and more.',
    }),
  )
}

async function guestDeps(services: AppServices) {
  const rules = await getSetting(services.db, 'checkin.house_rules')
  return {
    db: services.db,
    cipher: services.cipher,
    now: services.now,
    currentHouseRulesVersion: rules?.version ?? null,
  }
}

export async function enterGuestAction(
  services: AppServices,
  stayId: string,
  isLead: boolean,
  input: GuestFormInput,
): Promise<ActionResult> {
  const result = await enterGuest(
    { stayId, isLead, ...input },
    await guestDeps(services),
  )
  if (!result.ok) return guestRefusal(result.error)
  return done(
    result.value.checkInCompleted
      ? 'Guest saved. The check-in is complete now.'
      : 'Guest saved.',
  )
}

export async function editGuestAction(
  services: AppServices,
  stayId: string,
  guestId: string,
  input: GuestFormInput,
): Promise<ActionResult> {
  const result = await editGuest(
    { stayId, guestId, ...input },
    await guestDeps(services),
  )
  if (!result.ok) return guestRefusal(result.error)
  return done(
    result.value.changedFields.length === 0
      ? 'Nothing changed.'
      : 'Guest saved. A guest already reported to ЕСТИ gets a correction row.',
  )
}

// Erase guest data now (decision 101).

export async function eraseGuestDataAction(
  services: AppServices,
  stayId: string,
  confirmation: string,
): Promise<ActionResult> {
  if (confirmation.trim() !== ERASE_CONFIRMATION)
    return refused(`Type ${ERASE_CONFIRMATION} to confirm.`)
  const retention = await readRetentionSettings(services.db)
  const result = await eraseGuestData(
    { stayId },
    { db: services.db, cipher: services.cipher, now: services.now, retention },
  )
  if (!result.ok) return refused(wordsFor(result.error))
  return done(
    result.value.stage === 'during_retention'
      ? 'Erased what the law does not ask us to keep: the house-rules record. The ID fields stay until the end of retention (the ЕСТИ register duty). Problem reports are not built yet, so there were none to erase.'
      : `Everything personal is erased: ${result.value.guestsErased} guest record(s).`,
  )
}
