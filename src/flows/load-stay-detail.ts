// The owner's stay page (product spec 3.7 "Stay detail"): the stay facts, its four statuses, the link state, the door
// codes with which one the guest sees now (decision 118: a held code is shown only while it still lets the guest in),
// the check-in and the guests. ID fields stay masked here: each guest shows a first name and an initial only. The full
// register (every field, the date of issue included) is `viewGuestRegister`, which writes one `guest_data_viewed`
// audit row per view. PINs are never in the view: `loadCodeMessage` returns the ready chat message on request.
// Never logs a name, ID value or PIN.
import { codeWindow, guestAccessView } from '#/modules/access'
import {
  listPointNamesByIds,
  loadAccessPointContent,
  loadGuestAccessData,
} from '#/modules/access/index.server'
import type { Grant, GrantStatus } from '#/modules/access'
import { ownerActionsFor } from '#/modules/alerts'
import type { AlertKind, RepeatMode } from '#/modules/alerts'
import { listOpenAlertsForSubject } from '#/modules/alerts/index.server'
import { recordAudit } from '#/modules/audit/index.server'
import {
  getCheckIn,
  listGuests,
  listRegistrationGuests,
} from '#/modules/check-in/index.server'
import type { CheckInLocale, Identity } from '#/modules/check-in'
import type { GuestRecord } from '#/modules/check-in/index.server'
import { findCurrentLink } from '#/modules/guest-links/index.server'
import { linkState } from '#/modules/guest-links'
import type { LinkState } from '#/modules/guest-links'
import { listStayRegistrations } from '#/modules/registration/index.server'
import { countOpenStayReports } from '#/modules/problems/index.server'
import { getSettings } from '#/modules/settings/index.server'
import { effectiveStayTimes } from '#/modules/stays'
import { getStayRecord, listApartments } from '#/modules/stays/index.server'
import type { StayRecord, StayTimeSettings } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import { compareDays, sofiaDateOf } from '#/shared/sofia-time'
import { toAccessStay } from './access-support'
import { isRowDueForExport } from './esti-due-rule'
import { planRegistrationRows } from '#/modules/registration'
import type { HashKey } from '#/modules/registration'
import {
  loadPlanApartments,
  toPlanGuest,
  toPlanStay,
} from './plan-registrations'
import { maskedNameOf } from './masked-name'
import { estiGuestReview, portalCoversStay } from './esti-guest-coverage'
import type { EstiGuestReview } from './esti-guest-coverage'
import { chatTitleOf, codeMessageText, kindOf } from './send-code-message'
import type { ChatCode } from './send-code-message'
import { stayAdminStatus } from './stay-admin-status'
import type { StayAdminStatus, StayStatusFacts } from './stay-admin-status'

export interface LoadStayDetailDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly stayTimes: StayTimeSettings
  readonly rowHashKey: HashKey
  /** SwitchBot is set up (`services.access`): without it no code action is offered. */
  readonly accessConfigured: boolean
}

export interface StayFactsView {
  readonly id: string
  readonly shortId: string
  readonly beds24BookingId: number
  readonly apartmentCode: string | null
  readonly status: 'pending' | 'confirmed' | 'cancelled'
  readonly channel: string
  readonly arrivalOn: string
  readonly departureOn: string
  /** Effective times (override or settings), ISO; null when the settings times are not set. */
  readonly checkInAt: string | null
  readonly checkOutAt: string | null
  /** Which sides the owner's override holds (decision 100). */
  readonly overridden: { readonly checkIn: boolean; readonly checkOut: boolean }
  readonly numAdult: number
  readonly numChild: number
  readonly leadName: string | null
  readonly noShow: {
    readonly at: string
    readonly by: 'beds24' | 'owner'
  } | null
  readonly leftEarlyOn: string | null
  readonly cancelledAt: string | null
  readonly purged: boolean
}

export interface LinkView {
  readonly state: LinkState
  readonly expiresAt: string
  readonly writtenAt: string | null
  readonly writeAttempts: number
  readonly lastWriteError: string | null
  readonly firstOpenedAt: string | null
  readonly lastOpenedAt: string | null
}

export interface GrantView {
  readonly id: string
  readonly accessPointName: string
  readonly apartmentCode: string | null
  readonly status: GrantStatus
  readonly revokeHeld: boolean
  readonly startsAt: string
  readonly endsAt: string
  readonly confirmedAt: string | null
  readonly firstShownAt: string | null
  readonly chatSentAt: string | null
  readonly revokeReason: string | null
  readonly revokedAt: string | null
  readonly attempts: number
  readonly replacesGrantId: string | null
  /** The guest's access page shows this code now (decision 118). */
  readonly shownToGuest: boolean
  readonly canRevokeNow: boolean
  readonly canRetry: boolean
}

export interface CheckInView {
  readonly status: 'not_started' | 'completed' | 'released'
  readonly houseRulesVersion: number | null
  readonly houseRulesAcceptedAt: string | null
  readonly privacyConfirmedAt: string | null
  readonly completedAt: string | null
  readonly completedBy: string | null
  readonly releasedAt: string | null
  /** The owner's own reminder from "release access". */
  readonly releasedNote: string | null
  readonly locale: CheckInLocale | null
}

export interface GuestView {
  readonly id: string
  readonly position: number
  readonly isLead: boolean
  readonly status: 'draft' | 'confirmed'
  readonly entryMethod: string
  readonly citizenshipGroup: string | null
  readonly isMinor: boolean
  readonly arrivalOn: string | null
  readonly departureOn: string | null
  readonly purged: boolean
  /** First name and the last name's initial ("Ivan P."); null once purged. */
  readonly maskedName: string | null
}

export interface StayAlertView {
  readonly id: string
  readonly kind: AlertKind
  readonly severity: 'urgent' | 'normal'
  readonly title: string
  readonly createdAt: string
  readonly acknowledgedAt: string | null
  readonly canAcknowledge: boolean
  /** An event kind no check resolves: the owner's "Resolve" is offered. Otherwise it clears by itself when fixed. */
  readonly canResolve: boolean
}

export interface StayDetail {
  readonly estiReview: EstiGuestReview | null
  readonly stay: StayFactsView
  readonly statuses: StayAdminStatus
  readonly link: LinkView | null
  readonly grants: readonly GrantView[]
  readonly checkIn: CheckInView | null
  readonly guests: readonly GuestView[]
  readonly guestCounts: { readonly booked: number; readonly confirmed: number }
  readonly registrations: {
    readonly pending: number
    readonly exported: number
    readonly submitted: number
    readonly correctionsDue: number
  }
  readonly alerts: readonly StayAlertView[]
  readonly can: {
    readonly release: boolean
    readonly markNoShow: boolean
    readonly clearNoShow: boolean
    readonly markLeftEarly: boolean
    readonly clearLeftEarly: boolean
    readonly clearTimeOverride: boolean
    readonly newDoorCode: boolean
    readonly enterGuest: boolean
    /** An open `code_chat_failed` alert: "Code sent by hand" is offered. */
    readonly markCodeSentByHand: boolean
    readonly showCodeMessage: boolean
  }
}

const iso = (date: Date | null): string | null => date?.toISOString() ?? null

/** The stay's open alerts, urgent first, then newest, with what the owner may do with each. */
type StoredStayAlert = StayAlertView & { readonly repeats: RepeatMode }

async function openStayAlerts(
  db: AppDb,
  stayId: string,
): Promise<readonly StoredStayAlert[]> {
  const open = await listOpenAlertsForSubject(db, { type: 'stay', id: stayId })
  return open.map((alert) => {
    const actions = ownerActionsFor(alert)
    return {
      id: alert.id,
      kind: alert.kind,
      severity: alert.severity,
      title: alert.title,
      createdAt: alert.createdAt.toISOString(),
      acknowledgedAt: iso(alert.acknowledgedAt),
      canAcknowledge: actions.canAcknowledge,
      canResolve: actions.canResolve,
      repeats: alert.repeats,
    }
  })
}

interface PointName {
  readonly name: string
  readonly apartmentCode: string | null
}

/** Names of the points the grants use (a moved stay's old door too), and their apartment codes. Nothing decrypted. */
async function pointNames(
  db: AppDb,
  ids: readonly string[],
): Promise<ReadonlyMap<string, PointName>> {
  const points = await listPointNamesByIds(db, ids)
  if (points.size === 0) return new Map()
  const codes = new Map((await listApartments(db)).map((a) => [a.id, a.code]))
  return new Map(
    [...points.values()].map((point) => [
      point.id,
      {
        name: point.name,
        apartmentCode:
          point.apartmentId === null
            ? null
            : (codes.get(point.apartmentId) ?? null),
      },
    ]),
  )
}

function guestViewOf(guest: GuestRecord): GuestView {
  return {
    id: guest.id,
    position: guest.position,
    isLead: guest.isLead,
    status: guest.status,
    entryMethod: guest.entryMethod,
    citizenshipGroup: guest.citizenshipGroup,
    isMinor: guest.isMinor,
    arrivalOn: guest.arrivalOn,
    departureOn: guest.departureOn,
    purged: guest.purgedAt !== null,
    maskedName: maskedNameOf(guest.identity),
  }
}

function stayFactsView(
  record: StayRecord,
  code: string | null,
  times: StayTimeSettings,
): StayFactsView {
  const effective = effectiveStayTimes(record, times)
  return {
    id: record.id,
    shortId: record.shortId,
    beds24BookingId: record.beds24BookingId,
    apartmentCode: code,
    status: record.status,
    channel: record.channel,
    arrivalOn: record.arrivalOn,
    departureOn: record.departureOn,
    checkInAt: iso(effective.checkInAt),
    checkOutAt: iso(effective.checkOutAt),
    overridden: {
      checkIn: record.timesOverridden && record.checkInAt !== null,
      checkOut: record.timesOverridden && record.checkOutAt !== null,
    },
    numAdult: record.numAdult,
    numChild: record.numChild,
    leadName: record.leadName,
    noShow:
      record.noShowAt === null || record.noShowBy === null
        ? null
        : { at: record.noShowAt.toISOString(), by: record.noShowBy },
    leftEarlyOn: record.leftEarlyOn,
    cancelledAt: iso(record.cancelledAt),
    purged: record.purgedAt !== null,
  }
}

function grantViewOf(
  grant: Grant,
  points: ReadonlyMap<string, PointName>,
  shown: ReadonlySet<string>,
  accessConfigured: boolean,
): GrantView {
  const point = points.get(grant.accessPointId)
  return {
    id: grant.id,
    accessPointName: point?.name ?? 'Unknown door',
    apartmentCode: point?.apartmentCode ?? null,
    status: grant.status,
    revokeHeld: grant.revokeHeld,
    startsAt: grant.startsAt.toISOString(),
    endsAt: grant.endsAt.toISOString(),
    confirmedAt: iso(grant.confirmedAt),
    firstShownAt: iso(grant.firstShownAt),
    chatSentAt: iso(grant.chatSentAt),
    revokeReason: grant.revokeReason,
    revokedAt: iso(grant.revokedAt),
    attempts: grant.attempts,
    replacesGrantId: grant.replacesGrantId,
    shownToGuest: shown.has(grant.id),
    canRevokeNow:
      accessConfigured && grant.revokeHeld && grant.status === 'confirmed',
    canRetry: accessConfigured && grant.status === 'failed',
  }
}

const LIVE: ReadonlySet<GrantStatus> = new Set([
  'planned',
  'creating',
  'confirmed',
])

/** Newest first: the code the guest has now on top, the history below. */
const byNewest = (a: Grant, b: Grant): number =>
  b.createdAt.getTime() - a.createdAt.getTime()

function registrationCounts(
  rows: readonly { readonly status: string; readonly action: string }[],
): StayDetail['registrations'] {
  const countOf = (test: (r: (typeof rows)[number]) => boolean) =>
    rows.filter(test).length
  return {
    pending: countOf((r) => r.status === 'pending' && r.action === 'NEW'),
    exported: countOf((r) => r.status === 'exported'),
    submitted: countOf(
      (r) => r.status === 'submitted' || r.status === 'done_in_portal',
    ),
    correctionsDue: countOf(
      (r) => r.status === 'pending' && r.action !== 'NEW',
    ),
  }
}

/** The independent reads of the stay page, run together. */
async function readStayParts(
  deps: LoadStayDetailDeps,
  stayId: string,
  record: StayRecord,
) {
  const [
    checkIn,
    guests,
    link,
    registrations,
    alerts,
    apartments,
    estiSettings,
  ] = await Promise.all([
    getCheckIn(deps.db, stayId),
    listRegistrationGuests(deps.db, deps.cipher, stayId),
    findCurrentLink(deps.db, stayId),
    listStayRegistrations(deps.db, stayId),
    openStayAlerts(deps.db, stayId),
    loadPlanApartments(deps.db),
    getSettings(deps.db, ['esti.corrections_in_csv', 'esti.reminder_time']),
  ])
  // Read only. Opening a stay must not create registrations or acquire the export lock.
  const plan = planRegistrationRows({
    stay: toPlanStay(record, deps.stayTimes),
    guests: guests.map(toPlanGuest),
    existingRows: registrations,
    apartments,
    hashKey: deps.rowHashKey,
  })
  const openProblemReports = await countOpenStayReports(deps.db, stayId)
  return {
    checkIn,
    guests,
    link,
    registrations,
    alerts,
    code: apartments.find((a) => a.id === record.apartmentId)?.code ?? null,
    estiBlocker: plan.blockers.at(0)?.kind,
    correctionsInCsv: estiSettings['esti.corrections_in_csv'],
    reminderTime: estiSettings['esti.reminder_time'],
    openProblemReports,
  }
}

type StayParts = Awaited<ReturnType<typeof readStayParts>>

/** The grants, the names of their doors, and which grants the guest's access page shows now (decision 118). */
async function readGrantState(
  deps: LoadStayDetailDeps,
  record: StayRecord,
  checkInStatus: CheckInView['status'],
  now: Date,
) {
  const accessStay = toAccessStay(record, checkInStatus, deps.stayTimes)
  const data = await loadGuestAccessData(deps.db, deps.cipher, accessStay)
  const window = codeWindow(accessStay)
  const guestSees = guestAccessView({
    stay: accessStay,
    window: window.ok ? window.value : null,
    accessPoints: data.accessPoints,
    grants: data.grants,
    now,
  })
  const shown = new Set(
    guestSees.items.flatMap((item) =>
      item.code.kind === 'grant' ? [item.code.grantId] : [],
    ),
  )
  const points = await pointNames(deps.db, [
    ...new Set(data.grants.map((g) => g.accessPointId)),
  ])
  return { grants: data.grants, shown, points }
}

type GrantState = Awaited<ReturnType<typeof readGrantState>>

/** What the four statuses are worked out from: plain facts, no rows. */
function statusFactsOf(
  record: StayRecord,
  parts: StayParts,
  grants: readonly Grant[],
  confirmedGuests: number,
  now: Date,
): StayStatusFacts {
  const { checkIn, link, alerts } = parts
  const today = sofiaDateOf(now)
  return {
    status: record.status,
    hasApartment: record.apartmentId !== null,
    noShow: record.noShowAt !== null,
    checkInStatus: checkIn?.status ?? 'not_started',
    bookedGuests: record.numAdult + record.numChild,
    estiConfirmedInPortal: portalCoversStay(
      record,
      parts.guests,
      parts.registrations,
    ),
    confirmedGuests,
    link:
      link === null
        ? null
        : {
            state: linkState(link, now),
            written: link.writtenAt !== null,
            opened: link.firstOpenedAt !== null,
          },
    grants: grants.map((g) => ({
      status: g.status,
      revokeHeld: g.revokeHeld,
      accessPointId: g.accessPointId,
      createdAt: g.createdAt,
    })),
    registrations: liveRegistrations(parts).map((r) => ({
      status: r.status as StayStatusFacts['registrations'][number]['status'],
      action: r.action,
      due: isRowDueForExport(r, today),
    })),
    openAlerts: alerts.map(({ kind, severity, repeats }) => ({
      kind,
      severity,
      repeats,
    })),
    openProblemReports: parts.openProblemReports,
    correctionsInCsv: parts.correctionsInCsv,
    estiBlocker: parts.estiBlocker,
    departed: compareDays(record.departureOn, today) < 0,
    purged: record.purgedAt !== null,
  }
}

const liveRegistrations = (parts: StayParts) =>
  parts.registrations.filter((r) => r.status !== 'void')

function linkViewOf(link: StayParts['link'], now: Date): LinkView | null {
  if (link === null) return null
  return {
    state: linkState(link, now),
    expiresAt: link.expiresAt.toISOString(),
    writtenAt: iso(link.writtenAt),
    writeAttempts: link.writeAttempts,
    lastWriteError: link.lastWriteError,
    firstOpenedAt: iso(link.firstOpenedAt),
    lastOpenedAt: iso(link.lastOpenedAt),
  }
}

function checkInViewOf(checkIn: StayParts['checkIn']): CheckInView | null {
  if (checkIn === null) return null
  return {
    status: checkIn.status,
    houseRulesVersion: checkIn.houseRulesVersion,
    houseRulesAcceptedAt: iso(checkIn.houseRulesAcceptedAt),
    privacyConfirmedAt: iso(checkIn.privacyConfirmedAt),
    completedAt: iso(checkIn.completedAt),
    completedBy: checkIn.completedBy,
    releasedAt: iso(checkIn.releasedAt),
    releasedNote: checkIn.releasedNote,
    locale: checkIn.locale,
  }
}

/** What the owner may do with the stay right now. */
function ownerCanOf(
  record: StayRecord,
  parts: StayParts,
  grants: readonly Grant[],
  accessConfigured: boolean,
): StayDetail['can'] {
  const booked = record.status === 'confirmed'
  const checkInStatus = parts.checkIn?.status ?? 'not_started'
  const hasLiveGrant = grants.some((g) => LIVE.has(g.status) && !g.revokeHeld)
  return {
    release: booked && checkInStatus === 'not_started',
    markNoShow: booked && record.noShowAt === null,
    clearNoShow: record.noShowBy === 'owner',
    markLeftEarly: booked && record.noShowAt === null,
    clearLeftEarly: record.leftEarlyOn !== null,
    clearTimeOverride: record.timesOverridden,
    newDoorCode: accessConfigured && booked && record.apartmentId !== null,
    enterGuest:
      record.status !== 'cancelled' &&
      record.purgedAt === null &&
      !record.estiPortalConfirmedAt,
    markCodeSentByHand: parts.alerts.some((a) => a.kind === 'code_chat_failed'),
    showCodeMessage:
      hasLiveGrant &&
      grants.some((g) => g.status === 'confirmed' && !g.revokeHeld),
  }
}

function grantViewsOf(
  state: GrantState,
  accessConfigured: boolean,
): readonly GrantView[] {
  return [...state.grants]
    .sort(byNewest)
    .map((g) => grantViewOf(g, state.points, state.shown, accessConfigured))
}

export async function loadStayDetail(
  stayId: string,
  deps: LoadStayDetailDeps,
): Promise<StayDetail | null> {
  const now = deps.now()
  const record = await getStayRecord(deps.db, deps.cipher, stayId)
  if (record === null) return null
  const parts = await readStayParts(deps, stayId, record)
  const { checkIn, guests, alerts } = parts
  const grantState = await readGrantState(
    deps,
    record,
    checkIn?.status ?? 'not_started',
    now,
  )
  const confirmedGuests = guests.filter((g) => g.status === 'confirmed').length
  const facts = statusFactsOf(
    record,
    parts,
    grantState.grants,
    confirmedGuests,
    now,
  )
  return {
    stay: stayFactsView(record, parts.code, deps.stayTimes),
    estiReview: estiGuestReview(record, guests, parts.registrations, {
      now,
      stayTimes: deps.stayTimes,
      reminderTime: parts.reminderTime,
    }),
    statuses: stayAdminStatus(facts),
    link: linkViewOf(parts.link, now),
    grants: grantViewsOf(grantState, deps.accessConfigured),
    checkIn: checkInViewOf(checkIn),
    guests: guests.map(guestViewOf),
    guestCounts: {
      booked: record.numAdult + record.numChild,
      confirmed: confirmedGuests,
    },
    registrations: registrationCounts(liveRegistrations(parts)),
    alerts: alerts.map(({ repeats: _repeats, ...alert }) => alert),
    can: ownerCanOf(record, parts, grantState.grants, deps.accessConfigured),
  }
}

// --- The register (audited) ---------------------------------------------------------------------------------------

export interface RegisterGuest {
  readonly id: string
  readonly position: number
  readonly isLead: boolean
  readonly status: 'draft' | 'confirmed'
  readonly arrivalOn: string | null
  readonly departureOn: string | null
  /** Every ID field as stored, the date of issue included; null once purged or erased. */
  readonly identity: Identity | null
}

/**
 * The stay's guests with every ID field (the register, with the date of issue). Each call writes one
 * `guest_data_viewed` audit row with the number of guests whose data it showed; nothing personal is logged.
 */
export async function viewGuestRegister(
  stayId: string,
  deps: Pick<LoadStayDetailDeps, 'db' | 'cipher'>,
): Promise<readonly RegisterGuest[] | null> {
  return deps.db.transaction(async (tx) => {
    const stay = await getStayRecord(tx, deps.cipher, stayId)
    if (stay === null) return null
    const guests = await listGuests(tx, deps.cipher, stayId)
    const shown = guests.filter((g) => g.identity !== null).length
    await recordAudit(tx, {
      actor: 'owner',
      action: 'guest_data_viewed',
      subjectType: 'stay',
      subjectId: stayId,
      details: { guestCount: shown },
    })
    logInfo('guest_data_viewed', { stayId, guests: shown })
    return guests.map((g) => ({
      id: g.id,
      position: g.position,
      isLead: g.isLead,
      status: g.status,
      arrivalOn: g.arrivalOn,
      departureOn: g.departureOn,
      identity: g.identity,
    }))
  })
}

// --- The ready code message ---------------------------------------------------------------------------------------

export interface CodeMessage {
  readonly en: string
  readonly bg: string
}

/**
 * The chat message with the stay's working codes (confirmed, not held), in English and Bulgarian, for the owner to
 * paste: a released stay gets its code this way (decision 118), and so does a stay whose automatic send gave up.
 * Holds PINs: returned to the owner only, never logged; each view writes a `code_message_viewed` audit row. Null
 * when there is no working code (nothing is audited then).
 */
export async function loadCodeMessage(
  stayId: string,
  deps: Pick<LoadStayDetailDeps, 'db' | 'cipher'>,
): Promise<CodeMessage | null> {
  return deps.db.transaction(async (tx) => {
    const record = await getStayRecord(tx, deps.cipher, stayId)
    if (record === null) return null
    const data = await loadGuestAccessData(tx, deps.cipher, record)
    const working = data.grants.filter(
      (g) => g.status === 'confirmed' && !g.revokeHeld && g.pin !== null,
    )
    if (working.length === 0) return null
    const contents = await loadAccessPointContent(
      tx,
      deps.cipher,
      working.map((g) => g.accessPointId),
    )
    // Each language names the doors its own way (the Bulgarian title when one is saved).
    const codesIn = (locale: CheckInLocale) =>
      working.map((g): ChatCode => ({
        name: chatTitleOf(contents.get(g.accessPointId), locale),
        kind: kindOf(data.accessPoints, g.accessPointId),
        pin: g.pin ?? '',
        window: { startsAt: g.startsAt, endsAt: g.endsAt },
      }))
    // The message holds the PIN: each view is audited, never the PIN itself.
    await recordAudit(tx, {
      actor: 'owner',
      action: 'code_message_viewed',
      subjectType: 'stay',
      subjectId: stayId,
      details: {},
    })
    return {
      en: codeMessageText('en', codesIn('en')),
      bg: codeMessageText('bg', codesIn('bg')),
    }
  })
}
