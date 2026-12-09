// The owner's stay page (product spec 3.7 "Stay detail"): the stay facts, its four statuses, the link state, the door
// codes with which one the guest sees now (decision 118: a held code is shown only while it still lets the guest in),
// the check-in and the guests. ID fields stay masked here: each guest shows a first name and an initial only. The full
// register (every field, the date of issue included) is `viewGuestRegister`, which writes one `guest_data_viewed`
// audit row per view. PINs are never in the view: `loadCodeMessage` returns the ready chat message on request.
// Never logs a name, ID value or PIN.
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { codeWindow, guestAccessView } from '#/modules/access'
import { loadGuestAccessData } from '#/modules/access/index.server'
import type { Grant, GrantStatus } from '#/modules/access'
import type { AlertKind } from '#/modules/alerts'
import { recordAudit } from '#/modules/audit/index.server'
import { getCheckIn, listGuests } from '#/modules/check-in/index.server'
import type { CheckInLocale, Identity } from '#/modules/check-in'
import type { GuestRecord } from '#/modules/check-in/index.server'
import { findCurrentLink } from '#/modules/guest-links/index.server'
import { linkState } from '#/modules/guest-links'
import type { LinkState } from '#/modules/guest-links'
import { listStayRegistrations } from '#/modules/registration/index.server'
import { countOpenStayReports } from '#/modules/problems/index.server'
import { getSetting } from '#/modules/settings'
import { effectiveStayTimes } from '#/modules/stays'
import { getStayRecord } from '#/modules/stays/index.server'
import type { StayRecord, StayTimeSettings } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import { compareDays, sofiaDateOf } from '#/shared/sofia-time'
import { toAccessStay } from './access-support'
import { isRowDueForExport } from './esti-due-rule'
import { maskedNameOf } from './masked-name'
import { isOwnerResolvable } from './resolve-alert'
import { codeMessageText } from './send-code-message'
import type { ChatCode } from './send-code-message'
import { stayAdminStatus } from './stay-admin-status'
import type { StayAdminStatus, StayStatusFacts } from './stay-admin-status'

export interface LoadStayDetailDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly stayTimes: StayTimeSettings
  /** SwitchBot is set up (`services.access`): without it no code action is offered (final admin review ADM-13). */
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

const alertRow = z.object({
  id: z.string(),
  kind: z.string(),
  severity: z.enum(['urgent', 'normal']),
  title: z.string(),
  created_at: z.union([z.string(), z.date()]),
  acknowledged_at: z.union([z.string(), z.date()]).nullable(),
  repeats: z.coerce.number().int(),
})

/** The stay's open alerts, urgent first, then newest (the alerts module has no read by subject yet). */
type StoredStayAlert = StayAlertView & { readonly repeats: number }

async function openStayAlerts(
  db: AppDb,
  stayId: string,
): Promise<readonly StoredStayAlert[]> {
  const result = await db.execute(sql`
    select id, kind, severity, title, created_at, acknowledged_at, repeats from alert
    where subject_type = 'stay' and subject_id = ${stayId} and resolved_at is null
    order by (severity = 'urgent') desc, created_at desc, id desc`)
  return result.rows.map((raw) => {
    const row = alertRow.parse(raw)
    return {
      id: row.id,
      kind: row.kind as AlertKind,
      severity: row.severity,
      title: row.title,
      createdAt: new Date(row.created_at).toISOString(),
      acknowledgedAt:
        row.acknowledged_at === null
          ? null
          : new Date(row.acknowledged_at).toISOString(),
      // Mode 1 stops on acknowledge; mode 2 repeats until resolved, so a button would do nothing.
      canAcknowledge: row.repeats === 1 && row.acknowledged_at === null,
      canResolve: isOwnerResolvable(row.kind as AlertKind),
      repeats: row.repeats,
    }
  })
}

const pointRow = z.object({
  id: z.string(),
  name: z.string(),
  code: z.string().nullable(),
})

/** Names of the points the grants use (a moved stay's old door too), and their apartment codes. Nothing decrypted. */
async function pointNames(
  db: AppDb,
  ids: readonly string[],
): Promise<ReadonlyMap<string, z.infer<typeof pointRow>>> {
  if (ids.length === 0) return new Map()
  const result = await db.execute(sql`
    select p.id, p.name, a.code from access_point p left join apartment a on a.id = p.apartment_id
    where p.id in (${sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    )})`)
  return new Map(
    result.rows.map((raw) => {
      const row = pointRow.parse(raw)
      return [row.id, row]
    }),
  )
}

async function apartmentCode(
  db: AppDb,
  apartmentId: string | null,
): Promise<string | null> {
  if (apartmentId === null) return null
  const result = await db.execute(
    sql`select code from apartment where id = ${apartmentId}`,
  )
  const code = result.rows.at(0)?.code
  return typeof code === 'string' ? code : null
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
  points: ReadonlyMap<string, z.infer<typeof pointRow>>,
  shown: ReadonlySet<string>,
  accessConfigured: boolean,
): GrantView {
  const point = points.get(grant.accessPointId)
  return {
    id: grant.id,
    accessPointName: point?.name ?? 'Unknown door',
    apartmentCode: point?.code ?? null,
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

export async function loadStayDetail(
  stayId: string,
  deps: LoadStayDetailDeps,
): Promise<StayDetail | null> {
  const now = deps.now()
  const record = await getStayRecord(deps.db, deps.cipher, stayId)
  if (record === null) return null
  const today = sofiaDateOf(now)
  const [checkIn, guests, link, registrations, alerts, code, correctionsInCsv] =
    await Promise.all([
      getCheckIn(deps.db, stayId),
      listGuests(deps.db, deps.cipher, stayId),
      findCurrentLink(deps.db, stayId),
      listStayRegistrations(deps.db, stayId),
      openStayAlerts(deps.db, stayId),
      apartmentCode(deps.db, record.apartmentId),
      getSetting(deps.db, 'esti.corrections_in_csv'),
    ])
  const openProblemReports = await countOpenStayReports(deps.db, stayId)
  const accessStay = toAccessStay(
    record,
    checkIn?.status ?? 'not_started',
    deps.stayTimes,
  )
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
  const live = registrations.filter((r) => r.status !== 'void')
  const confirmedGuests = guests.filter((g) => g.status === 'confirmed').length
  const facts: StayStatusFacts = {
    status: record.status,
    hasApartment: record.apartmentId !== null,
    noShow: record.noShowAt !== null,
    checkInStatus: checkIn?.status ?? 'not_started',
    bookedGuests: record.numAdult + record.numChild,
    confirmedGuests,
    link:
      link === null
        ? null
        : {
            state: linkState(link, now),
            written: link.writtenAt !== null,
            opened: link.firstOpenedAt !== null,
          },
    grants: data.grants.map((g) => ({
      status: g.status,
      revokeHeld: g.revokeHeld,
      accessPointId: g.accessPointId,
      createdAt: g.createdAt,
    })),
    registrations: live.map((r) => ({
      status: r.status as StayStatusFacts['registrations'][number]['status'],
      action: r.action,
      due: isRowDueForExport(r, today),
    })),
    openAlerts: alerts.map(({ kind, severity, repeats }) => ({
      kind,
      severity,
      repeats,
    })),
    openProblemReports,
    correctionsInCsv,
    departed: compareDays(record.departureOn, today) < 0,
    purged: record.purgedAt !== null,
  }
  const statuses = stayAdminStatus(facts)
  const booked = record.status === 'confirmed'
  const checkInStatus = checkIn?.status ?? 'not_started'
  const hasLiveGrant = data.grants.some(
    (g) => LIVE.has(g.status) && !g.revokeHeld,
  )
  return {
    stay: stayFactsView(record, code, deps.stayTimes),
    statuses,
    link:
      link === null
        ? null
        : {
            state: linkState(link, now),
            expiresAt: link.expiresAt.toISOString(),
            writtenAt: iso(link.writtenAt),
            writeAttempts: link.writeAttempts,
            lastWriteError: link.lastWriteError,
            firstOpenedAt: iso(link.firstOpenedAt),
            lastOpenedAt: iso(link.lastOpenedAt),
          },
    grants: [...data.grants]
      .sort(byNewest)
      .map((g) => grantViewOf(g, points, shown, deps.accessConfigured)),
    checkIn:
      checkIn === null
        ? null
        : {
            status: checkIn.status,
            houseRulesVersion: checkIn.houseRulesVersion,
            houseRulesAcceptedAt: iso(checkIn.houseRulesAcceptedAt),
            privacyConfirmedAt: iso(checkIn.privacyConfirmedAt),
            completedAt: iso(checkIn.completedAt),
            completedBy: checkIn.completedBy,
            releasedAt: iso(checkIn.releasedAt),
            releasedNote: checkIn.releasedNote,
            locale: checkIn.locale,
          },
    guests: guests.map(guestViewOf),
    guestCounts: {
      booked: record.numAdult + record.numChild,
      confirmed: confirmedGuests,
    },
    registrations: registrationCounts(live),
    alerts: alerts.map(({ repeats: _repeats, ...alert }) => alert),
    can: {
      release: booked && checkInStatus === 'not_started',
      markNoShow: booked && record.noShowAt === null,
      clearNoShow: record.noShowBy === 'owner',
      markLeftEarly: booked && record.noShowAt === null,
      clearLeftEarly: record.leftEarlyOn !== null,
      clearTimeOverride: record.timesOverridden,
      newDoorCode:
        deps.accessConfigured && booked && record.apartmentId !== null,
      enterGuest: record.status !== 'cancelled' && record.purgedAt === null,
      markCodeSentByHand: alerts.some((a) => a.kind === 'code_chat_failed'),
      showCodeMessage:
        hasLiveGrant &&
        data.grants.some((g) => g.status === 'confirmed' && !g.revokeHeld),
    },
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
    const points = await pointNames(
      tx,
      working.map((g) => g.accessPointId),
    )
    const codes = working.map((g): ChatCode => ({
      name: points.get(g.accessPointId)?.name ?? '',
      pin: g.pin ?? '',
      window: { startsAt: g.startsAt, endsAt: g.endsAt },
    }))
    // The message holds the PIN: each view is audited (final admin review, lead item e), never the PIN itself.
    await recordAudit(tx, {
      actor: 'owner',
      action: 'code_message_viewed',
      subjectType: 'stay',
      subjectId: stayId,
      details: {},
    })
    return {
      en: codeMessageText('en', codes),
      bg: codeMessageText('bg', codes),
    }
  })
}
