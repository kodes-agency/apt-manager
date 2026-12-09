// The owner's actions on the stay page. Each calls one flow and answers an ActionResult: done with a short plain
// message (and, for link and code actions, the ready chat messages), or refused with the flow's typed error put in
// plain words. stay-actions.ts wraps each one in a POST admin server function. Nothing personal is logged here; the
// flows log ids and counts.
//
// Resend and Replace run under the stay's link lock, so they get the short-budget Beds24 writer (`linkWriter`, one try,
// 5 s), never the long-retry `bookingSource`. Without Beds24 they still work in the shadow week (nothing is written
// before `links.cutover_on`); after the cut-over they are refused as not connected.
import { acknowledgeAlertByOwner } from '#/flows/acknowledge-alert'
import { resolveAlertByOwner } from '#/flows/resolve-alert'
import { editGuest, enterGuest } from '#/flows/admin-guests'
import type { AdminGuestError } from '#/flows/admin-guests'
import { eraseGuestData } from '#/flows/erase-guest-data'
import { markCodeSentByHand } from '#/flows/mark-code-sent-by-hand'
import { readJobSettings, readRetentionSettings } from '#/flows/flow-settings'
import type { JobSettings } from '#/flows/flow-settings'
import type { BookingWriter } from '#/flows/link-support'
import { replaceLink, resendLink } from '#/flows/link-admin'
import type { LinkAdminDeps, ReadyMessages } from '#/flows/link-admin'
import { newDoorCodeFlow } from '#/flows/new-door-code'
import { releaseAccess } from '#/flows/release-access'
import { retryDoorCode } from '#/flows/retry-door-code'
import { revokeDoorCode } from '#/flows/revoke-door-code'
import type { AppServices } from '#/flows/services'
import {
  clearStayLeftEarly,
  clearStayNoShow,
  clearStayTimeOverride,
  markStayLeftEarly,
  markStayNoShow,
  setStayTimeOverride,
} from '#/flows/stay-owner-actions'
import type { StayOwnerActionDeps } from '#/flows/stay-owner-actions'
import type { FieldError } from '#/modules/check-in'
import { getSetting } from '#/modules/settings'
import { isCalendarDay, isWallTime, sofiaWallTime } from '#/shared/sofia-time'

export type ActionResult =
  | {
      readonly ok: true
      readonly message: string
      /** Resend / Replace: the link with the ready English and Bulgarian chat messages. */
      readonly link?: { readonly url: string; readonly messages: ReadyMessages }
    }
  | {
      readonly ok: false
      readonly message: string
      /** Enter / edit guest: the fields the rules refused, each in plain words. */
      readonly fieldErrors?: readonly {
        readonly field: string
        readonly message: string
      }[]
    }

const refused = (message: string): ActionResult => ({ ok: false, message })
const done = (message: string): ActionResult => ({ ok: true, message })

/** What the owner sees for every lock that was not free within 5 s (review wave 4, B3). */
export const BUSY_MESSAGE = 'This stay is busy, try again in a moment.'
export const NOT_FOUND_MESSAGE =
  'This stay no longer exists. Go back to the list.'
/** The word the owner types to confirm "Erase guest data now". */
export const ERASE_CONFIRMATION = 'ERASE'

/** Plain words for the errors more than one flow returns; each action adds its own. */
const COMMON_ERRORS: Readonly<Partial<Record<string, string>>> = {
  busy: BUSY_MESSAGE,
  not_found: NOT_FOUND_MESSAGE,
  stay_not_found: NOT_FOUND_MESSAGE,
  conflict:
    'Something else changed this stay at the same moment. Reload the page and try again.',
}

function wordsFor(
  error: string,
  own: Readonly<Partial<Record<string, string>>> = {},
): string {
  return own[error] ?? COMMON_ERRORS[error] ?? `That did not work (${error}).`
}

async function ownerActionDeps(
  services: AppServices,
): Promise<StayOwnerActionDeps> {
  const [job, graceDays] = await Promise.all([
    readJobSettings(services.db),
    getSetting(services.db, 'links.grace_days'),
  ])
  return {
    db: services.db,
    cipher: services.cipher,
    now: services.now,
    settings: { graceDays, stayTimes: job.stayTimes },
    lockWaitMs: services.lockWaitMs,
  }
}

// --- Did not arrive, left early, time override -------------------------------------------------------------------

const AFTER_STAY_CHANGE =
  ' Door codes and ЕСТИ rows follow on the next five-minute run.'

export async function markNoShowAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const result = await markStayNoShow(stayId, await ownerActionDeps(services))
  return result.ok
    ? done(`Marked as did not arrive.${AFTER_STAY_CHANGE}`)
    : refused(wordsFor(result.error))
}

export async function clearNoShowAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const result = await clearStayNoShow(stayId, await ownerActionDeps(services))
  return result.ok
    ? done(`"Did not arrive" is undone.${AFTER_STAY_CHANGE}`)
    : refused(
        wordsFor(result.error, {
          not_owner_mark:
            'Beds24 marked this no-show, so it is cleared in Beds24, not here.',
        }),
      )
}

export async function markLeftEarlyAction(
  services: AppServices,
  stayId: string,
  day: string,
): Promise<ActionResult> {
  const result = await markStayLeftEarly(
    stayId,
    day,
    await ownerActionDeps(services),
  )
  return result.ok
    ? done(`Marked as left early.${AFTER_STAY_CHANGE}`)
    : refused(
        wordsFor(result.error, {
          invalid_day:
            'Pick a day from the arrival day to the departure day of this stay.',
        }),
      )
}

export async function clearLeftEarlyAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const result = await clearStayLeftEarly(
    stayId,
    await ownerActionDeps(services),
  )
  return result.ok
    ? done(`"Left early" is undone.${AFTER_STAY_CHANGE}`)
    : refused(wordsFor(result.error))
}

export interface TimeOverrideInput {
  /** Sofia day and wall time of the agreed check-in; both empty keeps the settings time. */
  readonly checkInDay: string | null
  readonly checkInTime: string | null
  readonly checkOutDay: string | null
  readonly checkOutTime: string | null
}

type Instant = Date | null | 'invalid'

function instantOf(day: string | null, time: string | null): Instant {
  if (day === null && time === null) return null
  if (day === null || time === null) return 'invalid'
  if (!isCalendarDay(day) || !isWallTime(time)) return 'invalid'
  return sofiaWallTime(day, time)
}

export async function setTimeOverrideAction(
  services: AppServices,
  stayId: string,
  input: TimeOverrideInput,
): Promise<ActionResult> {
  const checkInAt = instantOf(input.checkInDay, input.checkInTime)
  const checkOutAt = instantOf(input.checkOutDay, input.checkOutTime)
  if (checkInAt === 'invalid' || checkOutAt === 'invalid')
    return refused('Give both a day and a time for each side you change.')
  if (checkInAt === null && checkOutAt === null)
    return refused('Change the check-in, the check-out, or both.')
  const result = await setStayTimeOverride(
    stayId,
    { checkInAt, checkOutAt },
    await ownerActionDeps(services),
  )
  return result.ok
    ? done(
        `The new times are saved. The door code is recreated for them on the next five-minute run.`,
      )
    : refused(
        wordsFor(result.error, {
          invalid_times:
            'Those times do not work: the check-out must come after the check-in.',
        }),
      )
}

export async function clearTimeOverrideAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const result = await clearStayTimeOverride(
    stayId,
    await ownerActionDeps(services),
  )
  return result.ok
    ? done(
        `Back to the usual check-in and check-out times.${AFTER_STAY_CHANGE}`,
      )
    : refused(wordsFor(result.error))
}

// --- Release access ----------------------------------------------------------------------------------------------

export async function releaseAccessAction(
  services: AppServices,
  stayId: string,
  note: string | null,
): Promise<ActionResult> {
  const result = await releaseAccess(
    { stayId, note },
    { db: services.db, cipher: services.cipher, now: services.now },
  )
  return result.ok
    ? done(
        'Access released. The door code is made on the next five-minute run; once it is confirmed, "Show the code message" gives you the text to send in the platform chat.',
      )
    : refused(
        wordsFor(result.error, {
          not_booked: 'Only a booked stay can be released.',
          already_completed:
            'The guest has already checked in; there is nothing to release.',
          already_released: 'Access is already released.',
          note_too_long: 'The note is too long (500 characters at most).',
        }),
      )
}

// --- Resend and replace the link -----------------------------------------------------------------------------------

/** For the shadow week without Beds24: never called, because nothing is written before the cut-over. */
const NO_BEDS24: BookingWriter = {
  getBooking: () =>
    Promise.resolve({
      ok: false,
      error: { kind: 'unauthorized', detail: 'beds24 not configured' },
    }),
  writeGuestLink: () =>
    Promise.resolve({
      ok: false,
      error: { kind: 'unauthorized', detail: 'beds24 not configured' },
    }),
}

type LinkDeps =
  | { readonly kind: 'ok'; readonly deps: LinkAdminDeps }
  | { readonly kind: 'refused'; readonly message: string }

async function linkDeps(services: AppServices): Promise<LinkDeps> {
  const [job, graceDays]: [JobSettings, number] = await Promise.all([
    readJobSettings(services.db),
    getSetting(services.db, 'links.grace_days'),
  ])
  if (services.guestOrigin === null)
    return {
      kind: 'refused',
      message:
        'The guest address (GUEST_ORIGIN) is not set, so no link can be made.',
    }
  const writer = services.linkWriter ?? null
  if (services.beds24WritesEnabled === false && job.cutoverOn !== null)
    return {
      kind: 'refused',
      message:
        'Beds24 writes are switched off in this environment (they run in production only), so the link cannot be written.',
    }
  if (writer === null && job.cutoverOn !== null)
    return {
      kind: 'refused',
      message:
        'Beds24 is not connected, so the link cannot be read or written.',
    }
  return {
    kind: 'ok',
    deps: {
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      source: writer === null ? NO_BEDS24 : writer(job.propertyId),
      lockWaitMs: services.lockWaitMs,
      settings: {
        cutoverOn: job.cutoverOn,
        graceDays,
        guestOrigin: services.guestOrigin,
        stayTimes: job.stayTimes,
      },
    },
  }
}

const LINK_ERRORS: Readonly<Record<string, string>> = {
  no_active_link:
    'This stay has no working link. Use "Replace link" to make one.',
  no_link:
    'This stay has no link yet. It is made when the booking is confirmed.',
  beds24_unavailable: 'Beds24 could not be reached. Try again in a minute.',
  not_in_beds24:
    'The link in Beds24 is missing or different. Use "Replace link" to write a new one.',
  not_current_link:
    'The link in Beds24 is missing or different. Use "Replace link" to write a new one.',
  stay_not_confirmed: 'Only a booked stay can get a new link.',
  wrong_stay: 'That link belongs to another stay. Reload the page.',
  not_active: 'The link changed meanwhile. Reload the page and try again.',
  active_link_exists:
    'The link changed meanwhile. Reload the page and try again.',
  invalid_origin: 'The guest address (GUEST_ORIGIN) is not a valid address.',
  invalid_grace_days: 'The link grace days setting is not valid.',
}

export async function resendLinkAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const deps = await linkDeps(services)
  if (deps.kind === 'refused') return refused(deps.message)
  const result = await resendLink(stayId, deps.deps)
  if (!result.ok) return refused(wordsFor(result.error, LINK_ERRORS))
  return {
    ok: true,
    message:
      result.value.from === 'beds24'
        ? 'This is the link Beds24 holds. Paste the message into the platform chat.'
        : 'Not in Beds24 yet (before the cut-over): this is the app’s link. Paste the message into the platform chat.',
    link: { url: result.value.url, messages: result.value.messages },
  }
}

export async function replaceLinkAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const deps = await linkDeps(services)
  if (deps.kind === 'refused') return refused(deps.message)
  const result = await replaceLink(stayId, deps.deps)
  if (!result.ok) return refused(wordsFor(result.error, LINK_ERRORS))
  const where = result.value.written
    ? 'It is written to Beds24.'
    : 'It is not in Beds24 yet; the five-minute run writes it.'
  return {
    ok: true,
    message: `The old link no longer works. ${where} Send the new one in the platform chat. A leaked link may also need "New door code".`,
    link: { url: result.value.url, messages: result.value.messages },
  }
}

// --- Door codes ----------------------------------------------------------------------------------------------------

const SWITCHBOT_OFF =
  'SwitchBot is not connected, so door codes cannot be changed.'

export async function newDoorCodeAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  if (services.access === null) return refused(SWITCHBOT_OFF)
  const job = await readJobSettings(services.db)
  const result = await newDoorCodeFlow(
    { stayId },
    {
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      settings: job.access,
      stayTimes: job.stayTimes,
      prefix: services.access.prefix,
    },
  )
  return result.ok
    ? done(
        'A new code is on its way: the five-minute run puts it on the keypad and removes the old one. Once it is confirmed it is sent in the platform chat.',
      )
    : refused(
        wordsFor(result.error, {
          no_live_grant:
            'This stay has no door code yet; the first one is made automatically.',
          times_not_set:
            'The check-in and check-out times are not set in Settings.',
          window_invalid: 'The stay’s check-out is not after its check-in.',
          pin_unavailable:
            'No free code could be found for the keypad. Try again.',
          refused:
            'The current code cannot be replaced right now. Reload the page.',
        }),
      )
}

export async function revokeNowAction(
  services: AppServices,
  stayId: string,
  grantId: string,
): Promise<ActionResult> {
  const job = await readJobSettings(services.db)
  const result = await revokeDoorCode(
    { stayId, grantId },
    {
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      settings: job.access,
    },
  )
  if (!result.ok)
    return refused(
      wordsFor(result.error, {
        not_found: 'That code is not part of this stay. Reload the page.',
        not_held: 'That code is not held any more. Reload the page.',
      }),
    )
  // While door codes are paused no keypad call is made, removals included: the code keeps opening the door.
  const paused = !services.doorCodesEnabled
  const parts = [
    paused
      ? 'Door codes are paused (DOOR_CODES=off): the code stays on the keypad and keeps opening the door until door codes are switched back on; the first five-minute run after that removes it.'
      : 'The code is being removed from the keypad on the next five-minute run.',
    result.value.replacementLive
      ? 'The guest still has a working code on that door.'
      : paused
        ? ''
        : 'The guest has no working code on that door now.',
    result.value.linkRevoked ? 'The held guest link is revoked too.' : '',
  ]
  return done(parts.filter((p) => p !== '').join(' '))
}

export async function retryCodeAction(
  services: AppServices,
  stayId: string,
  grantId: string,
): Promise<ActionResult> {
  const job = await readJobSettings(services.db)
  const result = await retryDoorCode(
    { stayId, grantId },
    {
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      settings: job.access,
    },
  )
  return result.ok
    ? done('The code is sent to the keypad again on the next five-minute run.')
    : refused(
        wordsFor(result.error, {
          not_found: 'That code is not part of this stay. Reload the page.',
          not_failed: 'That code has not failed. Reload the page.',
          live_grant_exists:
            'That door already has a working code for this stay.',
        }),
      )
}

// --- Guests --------------------------------------------------------------------------------------------------------

export interface GuestFormInput {
  readonly identity: Readonly<Record<string, string>>
  readonly arrivalOn: string | null
  readonly departureOn: string | null
}

const FIELD_LABELS: Readonly<Record<string, string>> = {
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

const FIELD_ERROR_WORDS: Readonly<Record<string, string>> = {
  required: 'is required',
  invalid: 'is not valid',
  date_invalid: 'is not a real date',
  arrival_before_stay: 'is before the stay',
  departure_after_stay: 'is after the stay',
  departure_not_after_arrival: 'must be after the arrival day',
  birth_date_in_future: 'is in the future',
  country_invalid: 'is not a known country',
  document_number_invalid: 'may hold only letters A–Z and digits',
  document_number_too_long: 'is too long (20 characters at most)',
  document_type_invalid: 'is not a known document type',
  egn_birth_date_mismatch: 'does not match the date of birth',
  egn_checksum_mismatch: 'is not a valid ЕГН (check digit)',
  egn_invalid: 'must be 10 digits',
  egn_sex_mismatch: 'does not match the sex',
  issued_before_birth: 'is before the date of birth',
  issued_on_in_future: 'is in the future',
  name_not_cyrillic: 'must be in Cyrillic for a Bulgarian citizen',
  name_not_latin: 'must be in Latin letters as printed',
  name_too_long: 'is too long',
  name_has_diacritics: 'must be written without accents',
}

/** "Date of issue is required": the field's label and the rule, never the value. */
export function fieldErrorWords(error: FieldError): {
  readonly field: string
  readonly message: string
} {
  const label = FIELD_LABELS[error.field] ?? error.field
  const words = FIELD_ERROR_WORDS[error.code] ?? `is not valid (${error.code})`
  return { field: error.field, message: `${label} ${words}.` }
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

// --- Erase guest data now (decision 101) ----------------------------------------------------------------------------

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

// --- Alerts --------------------------------------------------------------------------------------------------------

export async function acknowledgeStayAlertAction(
  services: AppServices,
  alertId: string,
): Promise<ActionResult> {
  const result = await acknowledgeAlertByOwner(alertId, {
    db: services.db,
    now: services.now,
  })
  return result.ok
    ? done('Acknowledged. The alert stops repeating.')
    : refused('That alert is no longer open. Reload the page.')
}

/** "Resolve" on an event alert of the stay (final admin review ADM-1). */
export async function resolveStayAlertAction(
  services: AppServices,
  alertId: string,
): Promise<ActionResult> {
  const result = await resolveAlertByOwner(services.db, {
    alertId,
    now: services.now(),
  })
  if (result.ok) return done('Resolved.')
  return refused(
    result.error === 'source_owned'
      ? 'This alert clears by itself once the cause is fixed; it cannot be resolved by hand.'
      : 'That alert is no longer open. Reload the page.',
  )
}

// --- Code sent by hand (decision 120) ---------------------------------------------------------------------------------

export async function markCodeSentByHandAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const result = await markCodeSentByHand(services.db, {
    stayId,
    now: services.now(),
  })
  return result.ok
    ? done(
        'Noted: the app stops trying to send the code in the chat, and the alert clears on the next five-minute run.',
      )
    : refused(
        'The app is not stuck on sending this stay’s code any more. Reload the page.',
      )
}
