// The admin's stays list (product spec 3.7 "Upcoming stays"): current and upcoming stays by arrival, or past ones
// (newest first) behind the filter, each with its four statuses and the "needs attention" mark. "Needs attention" also
// holds departed stays that still have an open alert, a pending ЕСТИ row or a code on the keypad. One SQL query for the
// whole list (the stay row plus its check-in, guest count, current link, grants, registration rows and open alerts as
// correlated sub-selects), so a year of stays is still one round trip. The flows folder may not import module
// schemas, so the query names the tables in SQL; the DB test pins every column it reads. Only the lead guest's name
// is decrypted (the owner sees it in Beds24 anyway); a name that cannot be read is shown as missing and logged by id.
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logError } from '#/platform/log'
import { stayShortId } from '#/shared/ids'
import { getSetting } from '#/modules/settings/index.server'
import { compareDays, sofiaDateOf } from '#/shared/sofia-time'
import { rowDueForExportSql } from './esti-due-rule'
import { stayAdminStatus } from './stay-admin-status'
import type { StayAdminStatus, StayStatusFacts } from './stay-admin-status'

export type StayListFilter = 'current' | 'past'

/** Limit the number of guest names decrypted and sent to the owner per page. */
export const PAST_STAYS_LIMIT = 200
/** A guard only: two apartments never have this many current and future stays. */
export const CURRENT_STAYS_LIMIT = 1000

export interface StayListItem {
  readonly id: string
  readonly shortId: string
  readonly beds24BookingId: number
  /** `A10`, `A11`; null while the stay waits for an apartment. */
  readonly apartmentCode: string | null
  readonly arrivalOn: string
  readonly departureOn: string
  readonly status: 'pending' | 'confirmed' | 'cancelled'
  readonly noShow: boolean
  readonly leftEarlyOn: string | null
  readonly channel: string
  readonly leadName: string | null
  readonly guests: { readonly booked: number; readonly confirmed: number }
  readonly statuses: StayAdminStatus
}

export interface StayList {
  readonly filter: StayListFilter
  readonly page: number
  readonly pages: number
  readonly today: string
  /** Pinned stays first, then the others needing attention, each in list order. */
  readonly needsAttention: readonly StayListItem[]
  readonly stays: readonly StayListItem[]
}

export interface ListStaysDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
}

const isoInstant = z.union([z.string(), z.date()]).transform((v) => new Date(v))
const nullableInstant = isoInstant.nullable()

const rowSchema = z.object({
  id: z.string(),
  beds24_booking_id: z.coerce.number().int(),
  apartment_code: z.string().nullable(),
  status: z.enum(['pending', 'confirmed', 'cancelled']),
  channel: z.string(),
  arrival_on: z.string(),
  departure_on: z.string(),
  num_adult: z.coerce.number().int(),
  num_child: z.coerce.number().int(),
  lead_name_enc: z.string().nullable(),
  no_show_at: nullableInstant,
  left_early_on: z.string().nullable(),
  purged: z.boolean(),
  esti_confirmed_in_portal: z.boolean(),
  check_in_status: z.enum(['not_started', 'completed', 'released']).nullable(),
  confirmed_guests: z.coerce.number().int(),
  link: z
    .object({
      revoked: z.boolean(),
      revoke_reason: z.string().nullable(),
      held: z.boolean(),
      expires_at: isoInstant,
      written: z.boolean(),
      opened: z.boolean(),
    })
    .nullable(),
  grants: z.array(
    z.object({
      status: z.enum([
        'planned',
        'creating',
        'confirmed',
        'expired',
        'failed',
        'revoking',
        'revoked',
        'revoke_unverified',
        'cancelled',
      ]),
      revoke_held: z.boolean(),
      access_point_id: z.string(),
      created_at: isoInstant,
    }),
  ),
  registrations: z.array(
    z.object({
      status: z.enum(['pending', 'exported', 'submitted', 'done_in_portal']),
      action: z.enum(['NEW', 'UPD', 'DEL']),
      due: z.boolean(),
    }),
  ),
  alerts: z.array(
    z.object({
      kind: z.string(),
      severity: z.enum(['urgent', 'normal']),
      repeats: z.coerce.number().int(),
    }),
  ),
  open_problems: z.coerce.number().int(),
})
type Row = z.infer<typeof rowSchema>

/**
 * Departed stays that may still need the owner: an open alert or problem report, a pending ЕСТИ row, a code that
 * is still on the keypad (held, or its removal not confirmed), or guests never entered with nothing reported to ЕСТИ
 * (the same rule as `stayAdminStatus`). They join the current list's "needs attention" only.
 */
const GUESTS_STILL_OWED = sql`(
  s.status = 'confirmed' and s.no_show_at is null and s.purged_at is null
  and s.esti_portal_confirmed_at is null
  and not exists (select 1 from registration r where r.stay_id = s.id
    and r.status in ('exported', 'submitted', 'done_in_portal'))
  and ((ci.status = 'completed'
      and (select count(*) from guest g where g.stay_id = s.id and g.status = 'confirmed') < s.num_adult + s.num_child)
    or (ci.status = 'released'
      and not exists (select 1 from guest g where g.stay_id = s.id and g.status = 'confirmed'))))`

const STILL_OPEN_AFTER_DEPARTURE = sql`(
  exists (select 1 from alert al where al.subject_type = 'stay' and al.subject_id = s.id and al.resolved_at is null)
  or exists (select 1 from problem_report pr where pr.stay_id = s.id and pr.status = 'open')
  or exists (select 1 from registration r where r.stay_id = s.id and r.status = 'pending')
  or exists (select 1 from access_grant ag where ag.stay_id = s.id
    and (ag.status = 'revoke_unverified' or (ag.revoke_held and ag.status <> 'revoked')))
  or ${GUESTS_STILL_OWED})`

/**
 * Every stay of the filter with everything the statuses need, in list order. One query. The current view also reads
 * the departed stays that still have something open (`departed` true), for its attention list.
 */
function selectStays(
  db: AppDb,
  filter: StayListFilter,
  today: string,
  page: number,
) {
  const where =
    filter === 'current'
      ? sql`s.departure_on >= ${today} or (s.departure_on < ${today} and ${STILL_OPEN_AFTER_DEPARTURE})`
      : sql`s.departure_on < ${today}`
  const order =
    filter === 'current'
      ? sql`order by s.arrival_on asc, s.id asc limit ${CURRENT_STAYS_LIMIT}`
      : sql`order by s.arrival_on desc, s.id desc limit ${PAST_STAYS_LIMIT} offset ${(page - 1) * PAST_STAYS_LIMIT}`
  return db.execute(sql`
    select s.id, s.beds24_booking_id, a.code as apartment_code, s.status, s.channel,
      ${filter === 'past' ? sql`count(*) over ()` : sql`0`} as past_total,
      s.arrival_on::text as arrival_on, s.departure_on::text as departure_on, s.num_adult, s.num_child,
      s.lead_name_enc, s.no_show_at, s.left_early_on::text as left_early_on,
      s.purged_at is not null as purged, ci.status as check_in_status,
      s.esti_portal_confirmed_at is not null as esti_confirmed_in_portal,
      (select count(*) from guest g where g.stay_id = s.id and g.status = 'confirmed') as confirmed_guests,
      (select json_build_object(
          'revoked', gl.revoked_at is not null, 'revoke_reason', gl.revoke_reason, 'held', gl.revoke_held,
          'expires_at', gl.expires_at, 'written', gl.written_at is not null, 'opened', gl.first_opened_at is not null)
        from guest_link gl where gl.stay_id = s.id
        order by (gl.revoked_at is null) desc, gl.created_at desc, gl.id desc limit 1) as link,
      (select coalesce(json_agg(json_build_object('status', ag.status, 'revoke_held', ag.revoke_held,
          'access_point_id', ag.access_point_id, 'created_at', ag.created_at)), '[]'::json)
        from access_grant ag where ag.stay_id = s.id) as grants,
      (select coalesce(json_agg(json_build_object('status', r.status, 'action', r.action,
          'due', ${rowDueForExportSql(today)})), '[]'::json)
        from registration r where r.stay_id = s.id and r.status <> 'void') as registrations,
      (select coalesce(json_agg(json_build_object('kind', al.kind, 'severity', al.severity, 'repeats', al.repeats)),
          '[]'::json)
        from alert al where al.subject_type = 'stay' and al.subject_id = s.id and al.resolved_at is null) as alerts,
      (select count(*) from problem_report pr where pr.stay_id = s.id and pr.status = 'open') as open_problems
    from stay s
    left join apartment a on a.id = s.apartment_id
    left join check_in ci on ci.stay_id = s.id
    where ${where}
    ${order}`)
}

/** The same reading as guest-links' linkState, on the columns the query returns. */
function linkStateOf(
  link: NonNullable<Row['link']>,
  now: Date,
): NonNullable<StayStatusFacts['link']>['state'] {
  if (link.revoked)
    return link.revoke_reason === 'rotated'
      ? 'revoked_rotated'
      : 'revoked_cancelled'
  if (now.getTime() > link.expires_at.getTime()) return 'expired'
  return link.held ? 'held' : 'active'
}

/** What the statuses need besides the row: the ЕСТИ setting and today's date. */
export interface StatusContext {
  readonly now: Date
  readonly today: string
  readonly correctionsInCsv: boolean
}

/** Built from facts the query read; `kind` stays a string the alerts module wrote (shown as is). */
export function statusFactsOf(
  row: Row,
  context: StatusContext,
): StayStatusFacts {
  const { now } = context
  return {
    status: row.status,
    hasApartment: row.apartment_code !== null,
    noShow: row.no_show_at !== null,
    checkInStatus: row.check_in_status ?? 'not_started',
    bookedGuests: row.num_adult + row.num_child,
    confirmedGuests: row.confirmed_guests,
    estiConfirmedInPortal: row.esti_confirmed_in_portal,
    link:
      row.link === null
        ? null
        : {
            state: linkStateOf(row.link, now),
            written: row.link.written,
            opened: row.link.opened,
          },
    grants: row.grants.map((g) => ({
      status: g.status,
      revokeHeld: g.revoke_held,
      accessPointId: g.access_point_id,
      createdAt: g.created_at,
    })),
    registrations: row.registrations,
    openAlerts: row.alerts.map((a) => ({
      kind: a.kind as StayStatusFacts['openAlerts'][number]['kind'],
      severity: a.severity,
      repeats: a.repeats,
    })),
    openProblemReports: row.open_problems,
    correctionsInCsv: context.correctionsInCsv,
    departed: compareDays(row.departure_on, context.today) < 0,
    purged: row.purged,
  }
}

function leadNameOf(cipher: FieldCipher, row: Row): string | null {
  if (row.lead_name_enc === null) return null
  try {
    return cipher.decrypt(
      { table: 'stay', column: 'lead_name_enc', rowId: row.id },
      row.lead_name_enc,
    )
  } catch (error) {
    logError('stay_lead_name_unreadable', error, { stayId: row.id })
    return null
  }
}

function itemOf(
  cipher: FieldCipher,
  row: Row,
  context: StatusContext,
): StayListItem {
  return {
    id: row.id,
    shortId: stayShortId(row.beds24_booking_id),
    beds24BookingId: row.beds24_booking_id,
    apartmentCode: row.apartment_code,
    arrivalOn: row.arrival_on,
    departureOn: row.departure_on,
    status: row.status,
    noShow: row.no_show_at !== null,
    leftEarlyOn: row.left_early_on,
    channel: row.channel,
    leadName: leadNameOf(cipher, row),
    guests: {
      booked: row.num_adult + row.num_child,
      confirmed: row.confirmed_guests,
    },
    statuses: stayAdminStatus(statusFactsOf(row, context)),
  }
}

export async function listStaysForAdmin(
  filter: StayListFilter,
  deps: ListStaysDeps,
  requestedPage = 1,
): Promise<StayList> {
  const page =
    filter === 'past' &&
    Number.isSafeInteger(requestedPage) &&
    requestedPage > 0
      ? requestedPage
      : 1
  const now = deps.now()
  const today = sofiaDateOf(now)
  const [result, correctionsInCsv] = await Promise.all([
    selectStays(deps.db, filter, today, page),
    getSetting(deps.db, 'esti.corrections_in_csv'),
  ])
  // A stale bookmark can outlive the last page. Never present it as an empty history.
  if (page > 1 && !result.rows.length) return listStaysForAdmin(filter, deps)
  const pages = Math.max(
    1,
    Math.ceil(Number(result.rows[0]?.past_total ?? 0) / PAST_STAYS_LIMIT),
  )
  const context: StatusContext = { now, today, correctionsInCsv }
  const items = result.rows.map((raw) =>
    itemOf(deps.cipher, rowSchema.parse(raw), context),
  )
  // The current view lists the stays not yet departed; departed ones came only for their attention list.
  const stays =
    filter === 'current'
      ? items.filter((s) => compareDays(s.departureOn, today) >= 0)
      : items
  const needing = items.filter((s) => s.statuses.attention.length > 0)
  return {
    filter,
    page,
    pages,
    today,
    needsAttention: [
      ...needing.filter((s) => s.statuses.pinned),
      ...needing.filter((s) => !s.statuses.pinned),
    ],
    stays,
  }
}

const eventRow = z.object({
  stay_id: z.string(),
  booking_id: z.coerce.number().int(),
  apartment_code: z.string().nullable(),
  opened_at: nullableInstant,
  completed_at: nullableInstant,
})

/** A small, read-only timeline. The opening time is per link, not per page request. Only
 * guest submissions qualify. Older records inferred the actor from the lead guest, so
 * require the matching audit reference added when we began recording the actual submitter. */
export async function listGuestActivity(db: AppDb, now: Date, days: 1 | 7) {
  const since = new Date(now.getTime() - days * 86_400_000)
  const rows = await db.execute(sql`
    select s.id as stay_id, s.beds24_booking_id as booking_id, a.code as apartment_code,
      gl.first_opened_at as opened_at, ci.completed_at
    from stay s
    left join apartment a on a.id = s.apartment_id
    left join guest_link gl on gl.stay_id=s.id and gl.revoked_at is null and not gl.revoke_held
    left join check_in ci on ci.stay_id=s.id and ci.status='completed' and ci.completed_by='guest'
      and ci.completed_at >= ${since} and exists (
        select 1 from audit_log al where al.subject_type='stay' and al.subject_id=ci.stay_id
          and al.action='check_in_completed' and al.actor='guest' and al.details->>'checkInId'=ci.id
      )
    where s.status='confirmed' and s.no_show_at is null and s.purged_at is null
      and (gl.first_opened_at >= ${since} or ci.completed_at is not null)`)
  return rows.rows
    .flatMap((item) => {
      const row = eventRow.parse(item)
      const times = { opened: row.opened_at, completed: row.completed_at }
      return (['completed', 'opened'] as const).flatMap((kind) => {
        const time = times[kind]
        if (!time || time < since || time > now) return []
        return [
          {
            kind,
            at: time.toISOString(),
            stayId: row.stay_id,
            shortId: stayShortId(row.booking_id),
            apartmentCode: row.apartment_code,
          },
        ]
      })
    })
    .sort((a, b) => b.at.localeCompare(a.at))
}
