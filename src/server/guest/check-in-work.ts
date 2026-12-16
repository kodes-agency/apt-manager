// The work of the online check-in page (product spec 3.2), as plain functions over AppServices so they can be tested
// against a real database. The server functions in check-in.ts open the guest link first and then call these with the
// stay it resolved to: every function here is scoped to that one stay, so a guest id of another stay finds nothing.
// Views are shaped on purpose: guests show names and statuses only, never document data, ЕГН or birth dates, and a
// submitted check-in never shows ID data again (spec 3.1, 3.2). Problems come back as { field, code }, never values.
import { REQUIRED_FIELDS } from '#/modules/check-in'
import type {
  CompletionBlocker,
  FieldError,
  FieldWarning,
  RequiredFieldsTable,
} from '#/modules/check-in'
import { getSetting, getSettings } from '#/modules/settings/index.server'
import type { RuleHighlight } from '#/modules/settings'
import { getStayRecord } from '#/modules/stays/index.server'
import type { AppServices } from '#/flows/services'
import { deliverOwnerActivity } from '#/flows/owner-push'
import {
  reconcileAfterCheckIn,
  startAfterResponse,
} from '#/flows/scheduled/run-now'
import type { StartLater } from '#/flows/scheduled/run-now'
import {
  acceptCheckInHouseRules,
  confirmCheckInGuest,
  confirmCheckInPrivacy,
  readGuestDraft,
  saveGuestDraft,
  startCheckIn,
  submitCheckIn,
} from '#/flows/submit-check-in'
import type {
  CheckInView,
  GuestSideEntryMethod,
  GuestStatusView,
  SubmitCheckInDeps,
} from '#/flows/submit-check-in'
import {
  COUNTRY_CODES,
  USER_ASSIGNED_CODES,
  citizenshipGroupOf,
} from '#/shared/countries'
import type { CitizenshipGroup } from '#/shared/countries'
import { sofiaDateOf } from '#/shared/sofia-time'

export type PageLocale = 'en' | 'bg'

export interface HouseRulesView {
  readonly version: number
  readonly text: { readonly en: string; readonly bg: string }
  /** The rules shown as signs, in the owner's order; empty when the owner highlighted none. */
  readonly highlights: readonly RuleHighlight[]
}
export interface CountryView {
  readonly code: string
  readonly group: CitizenshipGroup
}

/** Everything the form needs: the field rules, the countries, the house rules and where the check-in stands. */
export interface CheckInFormView {
  readonly stay: {
    readonly arrivalOn: string
    readonly departureOn: string
    readonly numAdult: number
    readonly numChild: number
  }
  /** Today in Sofia: the latest day a birth or a document date can have. */
  readonly today: string
  readonly checkIn: CheckInView
  /** Null while the owner has written none: nothing to accept. */
  readonly houseRules: HouseRulesView | null
  readonly rules: RequiredFieldsTable
  readonly countries: readonly CountryView[]
  /** The `checkin.scan_enabled` setting: whether the guest is offered the document scanner. */
  readonly scanEnabled: boolean
  /** How long data is kept after check-out, in days, for the privacy notice's retention lines. */
  readonly retention: RetentionView
}

export interface RetentionView {
  /** `retention.id_days`: identity details and the house-rules acceptance. */
  readonly idDays: number
  /** `retention.problem_days`: problem reports. */
  readonly problemDays: number
}

export type Unavailable = { readonly kind: 'unavailable' }
/** Another write of this stay held its lock past the wait: nothing was saved; the page says "try again in a moment". */
export type Busy = { readonly kind: 'busy' }
export type Invalid = {
  readonly kind: 'invalid'
  readonly issues: readonly FieldError[]
}
export type RefusedReason =
  | 'guest_not_found'
  | 'guest_confirmed'
  | 'lead_exists'
  | 'too_many_guests'
  | 'no_house_rules'
  | 'house_rules_changed'
  | 'blocked'
export type Refused = {
  readonly kind: 'refused'
  readonly reason: RefusedReason
  /** Only for `blocked`: what is still missing. */
  readonly blockers?: readonly CompletionBlocker[]
}

export type FormOutcome =
  { readonly kind: 'ok'; readonly form: CheckInFormView } | Unavailable

export type GuestOutcome =
  | {
      readonly kind: 'ok'
      readonly guest: GuestStatusView
      readonly errors: readonly FieldError[]
      readonly warnings: readonly FieldWarning[]
    }
  | Unavailable
  | Busy
  | Invalid
  | Refused

export type DraftOutcome =
  | {
      readonly kind: 'ok'
      /** The card as typed: text values only. */
      readonly values: Readonly<Record<string, string>>
      readonly arrivalOn: string | null
      readonly departureOn: string | null
    }
  | Unavailable
  | Refused

export type SimpleOutcome = { readonly kind: 'ok' } | Unavailable | Refused
/** Accepting the house rules takes the stay's check-in lock, so it may also be busy. */
export type RulesOutcome = SimpleOutcome | Busy
export type SubmitOutcome =
  | { readonly kind: 'ok'; readonly newlyCompleted: boolean }
  | Unavailable
  | Busy
  | Refused

const COUNTRIES: readonly CountryView[] = [
  ...COUNTRY_CODES,
  ...USER_ASSIGNED_CODES,
].map((code) => ({ code, group: citizenshipGroupOf(code) }))

const UNAVAILABLE: Unavailable = { kind: 'unavailable' }
const BUSY: Busy = { kind: 'busy' }

export async function houseRulesOf(
  services: Pick<AppServices, 'db'>,
): Promise<HouseRulesView | null> {
  const rules = await getSetting(services.db, 'checkin.house_rules')
  return rules === null
    ? null
    : {
        version: rules.version,
        text: { en: rules.text.en, bg: rules.text.bg },
        highlights: rules.highlights,
      }
}

function depsOf(
  services: AppServices,
  houseRules: HouseRulesView | null,
): SubmitCheckInDeps {
  return {
    db: services.db,
    cipher: services.cipher,
    now: services.now,
    currentHouseRulesVersion: houseRules?.version ?? null,
    lockWaitMs: services.lockWaitMs,
  }
}

/** Gate errors (no such stay, not booked, purged) all look the same to the guest: the generic page. */
function gateOrRefused(kind: string): Unavailable | Refused {
  switch (kind) {
    case 'guest_not_found':
    case 'guest_confirmed':
    case 'lead_exists':
    case 'too_many_guests':
    case 'no_house_rules':
    case 'house_rules_changed':
      return { kind: 'refused', reason: kind }
    default:
      return UNAVAILABLE
  }
}

/** A writing step's refusal: busy (its own answer), or as gateOrRefused. */
function writeRefusal(kind: string): Unavailable | Busy | Refused {
  return kind === 'busy' ? BUSY : gateOrRefused(kind)
}

/** Opens the form: the check-in is created on the first visit, in the page language. */
export async function loadCheckInForm(
  services: AppServices,
  stayId: string,
  locale: PageLocale,
): Promise<FormOutcome> {
  // Three reads that need nothing from each other, each on its own pooled connection; the check-in starts after them
  // because it needs the house-rules version. None of them reads what starting the check-in writes.
  const [houseRules, settings, stay] = await Promise.all([
    houseRulesOf(services),
    getSettings(services.db, [
      'checkin.scan_enabled',
      'retention.id_days',
      'retention.problem_days',
    ]),
    getStayRecord(services.db, services.cipher, stayId),
  ])
  const started = await startCheckIn(
    { stayId, locale },
    depsOf(services, houseRules),
  )
  if (!started.ok || stay === null) return UNAVAILABLE
  return {
    kind: 'ok',
    form: {
      stay: {
        arrivalOn: stay.arrivalOn,
        departureOn: stay.departureOn,
        numAdult: stay.numAdult,
        numChild: stay.numChild,
      },
      today: sofiaDateOf(services.now()),
      checkIn: started.value,
      houseRules,
      rules: REQUIRED_FIELDS,
      countries: COUNTRIES,
      scanEnabled: settings['checkin.scan_enabled'],
      retention: {
        idDays: settings['retention.id_days'],
        problemDays: settings['retention.problem_days'],
      },
    },
  }
}

export interface GuestCardInput {
  /** Absent: a new guest. */
  readonly guestId?: string
  readonly isLead?: boolean
  readonly entryMethod: GuestSideEntryMethod
  readonly identity: unknown
  readonly arrivalOn?: string | null
  readonly departureOn?: string | null
}

export interface ConfirmCardInput extends Omit<
  GuestCardInput,
  'guestId' | 'entryMethod' | 'isLead'
> {
  readonly guestId: string
  /** Set when the card was filled from a scan after the draft was first saved. */
  readonly entryMethod?: GuestSideEntryMethod
}

/** Each guest is saved as a draft as soon as it is typed (decision 92). */
export async function saveGuestCard(
  services: AppServices,
  stayId: string,
  input: GuestCardInput,
): Promise<GuestOutcome> {
  const result = await saveGuestDraft(
    { ...input, stayId },
    depsOf(services, null),
  )
  if (result.ok) return { kind: 'ok', ...result.value }
  return result.error.kind === 'invalid'
    ? { kind: 'invalid', issues: result.error.issues }
    : writeRefusal(result.error.kind)
}

/** "Save guest": the draft becomes confirmed when the rules pass. */
export async function confirmGuestCard(
  services: AppServices,
  stayId: string,
  input: ConfirmCardInput,
): Promise<GuestOutcome> {
  const result = await confirmCheckInGuest(
    { ...input, stayId },
    depsOf(services, null),
  )
  if (result.ok)
    return {
      kind: 'ok',
      guest: result.value.guest,
      errors: [],
      warnings: result.value.warnings,
    }
  return result.error.kind === 'invalid'
    ? { kind: 'invalid', issues: result.error.issues }
    : writeRefusal(result.error.kind)
}

/** The guest accepts the house rules the page showed (`version`). */
export async function acceptRules(
  services: AppServices,
  stayId: string,
  version: number,
): Promise<RulesOutcome> {
  const houseRules = await houseRulesOf(services)
  const result = await acceptCheckInHouseRules(
    { stayId, version },
    depsOf(services, houseRules),
  )
  return result.ok ? { kind: 'ok' } : writeRefusal(result.error.kind)
}

/** The lead guest confirms the other guests were told about the privacy notice. */
export async function confirmPrivacy(
  services: AppServices,
  stayId: string,
): Promise<SimpleOutcome> {
  const result = await confirmCheckInPrivacy({ stayId }, depsOf(services, null))
  return result.ok ? { kind: 'ok' } : gateOrRefused(result.error.kind)
}

/**
 * Submit: completes the check-in once the lead guest is confirmed and the current house rules accepted. A check-in
 * completed by this submit starts the door-code reconcile at once (spec 3.4, architecture 7.2 step 5), after the
 * answer and under the 5-minute job's lease (src/flows/scheduled/run-now.ts); the guest never waits on SwitchBot.
 * `startLater` is the seam a test uses to await that run (and its follow-up, which confirms the code).
 */
export async function submitForm(
  services: AppServices,
  stayId: string,
  startLater: StartLater = startAfterResponse,
): Promise<SubmitOutcome> {
  const houseRules = await houseRulesOf(services)
  const result = await submitCheckIn({ stayId }, depsOf(services, houseRules))
  if (result.ok) {
    if (result.value.newlyCompleted) {
      startLater(() => reconcileAfterCheckIn(services, stayId, startLater))
      if (services.ownerPush)
        startLater(() => deliverOwnerActivity(services, startLater))
    }
    return { kind: 'ok', newlyCompleted: result.value.newlyCompleted }
  }
  if (result.error.kind === 'busy') return BUSY
  return result.error.kind === 'blocked'
    ? {
        kind: 'refused',
        reason: 'blocked',
        blockers: result.error.blockers,
      }
    : UNAVAILABLE
}

/** A draft guest as typed, so a reload loses nothing (decision 92). Confirmed guests are never returned. */
export async function loadGuestDraft(
  services: AppServices,
  stayId: string,
  guestId: string,
): Promise<DraftOutcome> {
  const result = await readGuestDraft(
    { stayId, guestId },
    depsOf(services, null),
  )
  if (!result.ok) return gateOrRefused(result.error.kind)
  const values: Record<string, string> = {}
  for (const [field, value] of Object.entries(result.value.identity))
    if (typeof value === 'string') values[field] = value
  return {
    kind: 'ok',
    values,
    arrivalOn: result.value.arrivalOn,
    departureOn: result.value.departureOn,
  }
}
