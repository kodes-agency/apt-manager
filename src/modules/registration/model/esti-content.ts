// Turns a stay, one guest and the apartment into the values of one ЕСТИ CSV row, or says what is wrong.
// Pure: dates stay as calendar days plus wall-clock times, so no time zone maths is needed here.
import type { Identity } from '#/modules/check-in'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { isWallTime } from '#/shared/sofia-time'
import {
  CHILD_WITHOUT_DOCUMENT_RULE,
  SAME_DAY_CHECK_OUT_TIME,
  TOURIST_PACKAGE_NO,
} from './open-questions'
import { contentIssue, formatDay } from './content-issue'
import type { ContentIssue } from './content-issue'
import { looksLikeFormula } from './formula-guard'
import { personColumns } from './person-columns'
import { CONTENT_FIELDS } from './row-hash'
import type { PersonColumns } from './person-columns'
import { guestStretch } from './stretch'
import type {
  EstiContent,
  PlanApartment,
  PlanGuest,
  PlanStay,
  RowSnapshot,
} from './types'
import type { ChildWithoutDocumentRule } from './open-questions'

export type { ContentIssue, ContentIssueKind } from './content-issue'

const PRICE_PATTERN = /^\d{1,8}(\.\d{1,2})?$/

export interface ContentSettings {
  readonly childWithoutDocumentRule?: ChildWithoutDocumentRule
}

export interface ContentInput {
  readonly stay: PlanStay
  readonly guest: PlanGuest
  /** The apartment; its `placeUin` is the one the entry was reported at once exported (the planner passes it). */
  readonly apartment: PlanApartment
  readonly settings?: ContentSettings
  /**
   * The snapshot of the entry's last reported row at this place, once exported (D8). Settings defaults (price,
   * times, room code) then come from it, so changing a default never creates UPDs; the stay's own values still win.
   */
  readonly frozen?: RowSnapshot | null
}

function normalisePrice(price: string | null | undefined): string | null {
  if (price === null || price === undefined || !PRICE_PATTERN.test(price))
    return null
  const [whole, cents = ''] = price.split('.')
  return `${whole}.${cents.padEnd(2, '0')}`
}

interface Sourced {
  readonly value: string | null
  readonly overridden: boolean
}

/**
 * The stay's override wins. Otherwise a frozen default is kept (D8), unless the frozen value was itself an
 * override that is gone now: then today's default applies, so removing an override gives a correction.
 */
function priceOf(input: ContentInput): Sourced {
  const { stay, frozen, apartment } = input
  if (stay.priceOverride !== null)
    return { value: normalisePrice(stay.priceOverride), overridden: true }
  const frozenDefault = frozen && frozen.overrides?.price !== true
  return {
    value: normalisePrice(
      frozenDefault ? frozen.avgNightPrice : apartment.defaultNightPrice,
    ),
    overridden: false,
  }
}

interface Side {
  readonly own: string | null
  readonly overridden: boolean
  readonly day: string
  readonly frozenTime: string | undefined
  readonly frozenDay: string | undefined
  readonly frozenWasOverride: boolean
}

/**
 * One time (check-in or check-out). The frozen time is kept only for the same day and only if it was a default:
 * a new day (Beds24 date change, left early) takes today's effective time, so a dropped override never sticks.
 */
function timeOf(side: Side): Sourced {
  if (side.overridden) return { value: side.own, overridden: true }
  const frozenStands = side.frozenDay === side.day && !side.frozenWasOverride
  return {
    value:
      frozenStands && side.frozenTime !== undefined
        ? side.frozenTime
        : side.own,
    overridden: false,
  }
}

type Window = Pick<
  RowSnapshot,
  'arrivalOn' | 'departureOn' | 'checkInTime' | 'checkOutTime'
> & { readonly checkInOwn: boolean; readonly checkOutOwn: boolean }

function windowOf(input: ContentInput): Result<Window, ContentIssue> {
  const stretch = guestStretch(input.stay, input.guest)
  if (!stretch.ok) return stretch
  if (stretch.value.kind === 'not_arrived')
    return err(contentIssue('invalid_dates', 'leftEarly'))
  const { arrivalOn, departureOn, leftOnArrivalDay } = stretch.value
  const { stay, frozen } = input
  const checkIn = timeOf({
    own: stay.checkInTime,
    overridden: stay.checkInOverridden,
    day: arrivalOn,
    frozenTime: frozen?.checkInTime,
    frozenDay: frozen?.arrivalOn,
    frozenWasOverride: frozen?.overrides?.checkInTime === true,
  })
  const checkOut = leftOnArrivalDay
    ? { value: SAME_DAY_CHECK_OUT_TIME, overridden: false }
    : timeOf({
        own: stay.checkOutTime,
        overridden: stay.checkOutOverridden,
        day: departureOn,
        frozenTime: frozen?.checkOutTime,
        frozenDay: frozen?.departureOn,
        frozenWasOverride: frozen?.overrides?.checkOutTime === true,
      })
  if (checkIn.value === null || checkOut.value === null)
    return err(contentIssue('times_not_set'))
  if (!isWallTime(checkIn.value) || !isWallTime(checkOut.value))
    return err(contentIssue('invalid_dates', 'time'))
  if (leftOnArrivalDay && checkIn.value >= checkOut.value)
    return err(contentIssue('invalid_dates', 'time'))
  return ok({
    arrivalOn,
    departureOn,
    checkInTime: checkIn.value,
    checkOutTime: checkOut.value,
    checkInOwn: checkIn.overridden,
    checkOutOwn: checkOut.overridden,
  })
}

function snapshotOf(input: ContentInput): Result<RowSnapshot, ContentIssue> {
  const price = priceOf(input)
  if (price.value === null) return err(contentIssue('price_missing'))
  const window = windowOf(input)
  if (!window.ok) return window
  const { checkInOwn, checkOutOwn, ...days } = window.value
  return ok({
    ...days,
    room: input.frozen?.room ?? input.apartment.code,
    avgNightPrice: price.value,
    overrides: {
      price: price.overridden,
      checkInTime: checkInOwn,
      checkOutTime: checkOutOwn,
    },
  })
}

/** The CSV content plus the non-personal snapshot the flow stores with the row. */
export interface BuiltRow {
  readonly content: EstiContent
  readonly snapshot: RowSnapshot
}

function identityOf(guest: PlanGuest): Result<Identity, ContentIssue> {
  return guest.identity === null
    ? err(contentIssue('missing_field', 'identity'))
    : ok(guest.identity)
}

function placeUinOf(apartment: PlanApartment): Result<string, ContentIssue> {
  const { placeUin } = apartment
  return placeUin === null || placeUin === ''
    ? err(contentIssue('place_uin_missing'))
    : ok(placeUin)
}

/** The first column a spreadsheet could run as a formula: one bad cell blocks this guest only (L1). */
function formulaIssue(content: EstiContent): ContentIssue | null {
  const field = CONTENT_FIELDS.find((key) => looksLikeFormula(content[key]))
  return field === undefined ? null : contentIssue('invalid_value', field)
}

function contentOf(
  snapshot: RowSnapshot,
  person: PersonColumns,
  placeUin: string,
  floor: number | null,
): Result<EstiContent, ContentIssue> {
  const checkIn = `${formatDay(snapshot.arrivalOn)} ${snapshot.checkInTime}`
  const content: EstiContent = {
    placeUin,
    // Assumption (open question 6): the registration date is the check-in time.
    registrationDate: checkIn,
    ...person,
    floor: floor === null ? '' : String(floor),
    room: snapshot.room,
    checkInDate: checkIn,
    checkOutDate: `${formatDay(snapshot.departureOn)} ${snapshot.checkOutTime}`,
    touristPackage: TOURIST_PACKAGE_NO,
    avgNightPrice: snapshot.avgNightPrice,
  }
  const issue = formulaIssue(content)
  return issue === null ? ok(content) : err(issue)
}

/** The person columns for one guest, minor or not on the reported arrival day (never a stale stored flag; L3). */
function personOf(
  guest: PlanGuest,
  arrivalOn: string,
  settings: ContentSettings | undefined,
): Result<PersonColumns, ContentIssue> {
  const identity = identityOf(guest)
  if (!identity.ok) return identity
  return personColumns(
    identity.value,
    arrivalOn,
    settings?.childWithoutDocumentRule ?? CHILD_WITHOUT_DOCUMENT_RULE,
  )
}

/** The ЕСТИ values and the snapshot for one guest in one stay, or the first thing that blocks the row. */
export function buildEstiRow(
  input: ContentInput,
): Result<BuiltRow, ContentIssue> {
  const identity = identityOf(input.guest)
  if (!identity.ok) return identity
  const placeUin = placeUinOf(input.apartment)
  if (!placeUin.ok) return placeUin
  const snapshot = snapshotOf(input)
  if (!snapshot.ok) return snapshot
  const person = personOf(input.guest, snapshot.value.arrivalOn, input.settings)
  if (!person.ok) return person
  const content = contentOf(
    snapshot.value,
    person.value,
    placeUin.value,
    input.apartment.floor,
  )
  return content.ok
    ? ok({ content: content.value, snapshot: snapshot.value })
    : content
}

/** The ЕСТИ values for one guest in one stay, or the first thing that blocks the row. */
export function buildEstiContent(
  input: ContentInput,
): Result<EstiContent, ContentIssue> {
  const built = buildEstiRow(input)
  return built.ok ? ok(built.value.content) : built
}

export interface DelContentInput {
  readonly guest: PlanGuest
  /** The snapshot of the reported row being deleted: the days, times, room and price the portal has. */
  readonly snapshot: RowSnapshot
  /** Where the entry was reported (the row's own place uin, not today's setting; M5). */
  readonly placeUin: string
  readonly floor: number | null
  readonly settings?: ContentSettings
}

/**
 * The content of a DEL row (M1): what the portal has (the reported snapshot) with today's identity, since the
 * reported identity is not kept. Its hash is the DEL row's `row_hash`, so a DEL passes isRowHashCurrent like any
 * other row, and an identity edit after planning re-plans the DEL instead of looping.
 */
export function buildDelContent(
  input: DelContentInput,
): Result<EstiContent, ContentIssue> {
  const person = personOf(input.guest, input.snapshot.arrivalOn, input.settings)
  if (!person.ok) return person
  return contentOf(input.snapshot, person.value, input.placeUin, input.floor)
}
