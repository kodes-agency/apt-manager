// The v1 scorecard (product spec 8, criteria 1-4 and 7): counts per arrival month, read from the database, so the
// owner can see whether the app meets its own success criteria. Counts only: no names, ID fields, codes, links or
// alert texts are read, let alone returned. Read-only, and the figures are the ones the database can give; where a
// criterion needs more than the database holds, the definition below says what is counted instead.
//
// Which stays count: confirmed, not a no-show, and arrived (the arrival day is over, in Sofia time). Cancelled
// stays never needed a way in. The arrival moment is the stay's check-in time, or 15:00 Sofia when none is set.
//
//   1 The whole path: a stay is "clean" when its link was written to Beds24, the guest completed check-in
//     themselves, a door code was confirmed, every NEW ЕСТИ row was exported or submitted (none still pending or
//     entered in the portal by hand), and the owner did none of the hand fixes the audit log records (releasing
//     access, a new or retried or hand-sent code, entering or editing a guest).
//   2 No silent lockout: a stay is "at risk" when, by its arrival, no code was confirmed, its link was never opened
//     or check-in was not done. It is "covered" when an alert about the stay was raised at least 24 hours before
//     arrival (or any time before it, for a booking made inside those 24 hours) or the guest was shown the lockbox
//     fallback. At risk and not covered is a silent lockout; the target is none. Resolved alerts are deleted after 90
//     days (data-model.md), so only recent months are complete.
//   3 No wrong code: a live code, shown to the guest, that belongs to another apartment than the stay's; and a code
//     still held or not confirmed deleted while another stay's live code uses the same door during its window, with
//     how many of those the owner was never alerted about. The database cannot show a code reaching the wrong guest
//     by any other route.
//   4 ЕСТИ on time: confirmed guests of arrived stays whose NEW row was exported by the end of their arrival day
//     (Sofia), and the correction rows (UPD, DEL) still pending.
//   7 The scanner: confirmed guests by how they were entered. The database holds no record of scan attempts, so the
//     "8 of 10 on the first or second try" bar cannot be read from it: this is the share of guests entered by a
//     scan, and `pnpm bench:mrz` measures the read rate.
//   Language (decision 168): completed check-ins by the page language stored on the check-in (`check_in.locale`),
//     so the owner sees whether the Bulgarian and English words are both used. Only that stored value: the
//     browser's language is not recorded, and a check-in without one (begun before it was stored, or by the owner)
//     counts as "not recorded".
//
// The flows folder may not import module schemas, so the queries name the tables in SQL; the DB test seeds every
// table and column they read.
import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { AppDb } from '#/platform/db/client'
import { SOFIA_TIME_ZONE, sofiaDateOf } from '#/shared/sofia-time'

/** A stay with no check-in time set is taken to arrive at this hour, Sofia time. */
const DEFAULT_ARRIVAL_TIME = '15:00'
/** Product spec 8, criterion 2: an alert at least this long before arrival. */
const ALERT_LEAD_HOURS = 24
/** The alerts that tell the owner a guest may not get in: the code, the link or the check-in. */
const WAY_IN_ALERT_KINDS = [
  'code_unconfirmed',
  'code_failed',
  'pin_unavailable',
  'window_invalid',
  'device_missing',
  'no_access_point',
  'stay_unassigned',
  'link_not_written',
  'link_missing',
  'link_not_opened',
  'checkin_missing',
  'checkin_missing_arrival_day',
] as const
/** The alerts that tell the owner a code is held or not confirmed deleted. */
const HELD_CODE_ALERT_KINDS = ['held_code', 'revoke_unverified'] as const
/** What an owner has to do by hand when the path did not work on its own (audit actions, by subject). */
const HAND_FIXES = {
  stay: ['access_released', 'door_code_renewed'],
  guest: ['guest_entered', 'guest_edited'],
  accessGrant: ['code_retried', 'code_sent_by_hand'],
} as const

export interface ScorecardMonth {
  /** The month of arrival, `YYYY-MM`. */
  readonly month: string
  /** Criterion 1. */
  readonly stays: number
  readonly cleanStays: number
  /** Criterion 2. */
  readonly staysAtRisk: number
  readonly alertedInTime: number
  readonly shownFallback: number
  readonly silentLockouts: number
  /** Criterion 3. */
  readonly shownForOtherApartment: number
  readonly heldOverlapping: number
  readonly heldOverlappingUnreported: number
  /** Criterion 4. */
  readonly guests: number
  readonly guestsExportedOnTime: number
  readonly correctionsPending: number
  /** Criterion 7. */
  readonly guestsScanned: number
  readonly guestsTyped: number
  readonly guestsEnteredByOwner: number
  /** Completed check-ins by stored page language. */
  readonly checkInsEnglish: number
  readonly checkInsBulgarian: number
  readonly checkInsNoLanguage: number
}

export interface ScorecardDeps {
  readonly db: AppDb
  readonly now: () => Date
}

const count = z.coerce.number().int().nonnegative()
const monthKey = z.string().regex(/^\d{4}-\d{2}$/)

const list = (values: readonly string[]): SQL =>
  sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )

/** The stays the scorecard looks at, as the CTE `arrived` (alias `a`): see the header for which. */
function arrivedStays(today: string): SQL {
  return sql`arrived as (
    select s.id, s.apartment_id, s.created_at, s.fallback_shown_at, s.arrival_on,
      to_char(s.arrival_on, 'YYYY-MM') as month,
      coalesce(s.check_in_at, (s.arrival_on + ${DEFAULT_ARRIVAL_TIME}::time) at time zone ${SOFIA_TIME_ZONE}) as arrival_at
    from stay s
    where s.status = 'confirmed' and s.no_show_at is null and s.arrival_on < ${today}::date
  )`
}

async function rows<TShape extends z.ZodType>(
  db: AppDb,
  query: SQL,
  shape: TShape,
): Promise<ReadonlyArray<z.infer<TShape>>> {
  const result = await db.execute(query)
  return result.rows.map((row) => shape.parse(row))
}

const wholePathShape = z.object({
  month: monthKey,
  stays: count,
  clean: count,
})

function wholePath(db: AppDb, today: string) {
  return rows(
    db,
    sql`with ${arrivedStays(today)}
    select a.month, count(*) as stays,
      count(*) filter (where
        exists (select 1 from guest_link l where l.stay_id = a.id and l.written_at is not null)
        and exists (select 1 from check_in c where c.stay_id = a.id and c.status = 'completed'
          and c.completed_by = 'guest')
        and exists (select 1 from access_grant g where g.stay_id = a.id and g.confirmed_at is not null)
        and exists (select 1 from registration r where r.stay_id = a.id and r.action = 'NEW'
          and r.status in ('exported', 'submitted'))
        and not exists (select 1 from registration r where r.stay_id = a.id and r.action = 'NEW'
          and r.status in ('pending', 'done_in_portal'))
        and not exists (select 1 from audit_log al where al.actor = 'owner' and (
          (al.subject_type = 'stay' and al.subject_id = a.id and al.action in (${list(HAND_FIXES.stay)}))
          or (al.subject_type = 'guest' and al.action in (${list(HAND_FIXES.guest)})
            and al.subject_id in (select g.id from guest g where g.stay_id = a.id))
          or (al.subject_type = 'access_grant' and al.action in (${list(HAND_FIXES.accessGrant)})
            and al.subject_id in (select g.id from access_grant g where g.stay_id = a.id))))
      ) as clean
    from arrived a group by a.month`,
    wholePathShape,
  )
}

const lockoutShape = z.object({
  month: monthKey,
  at_risk: count,
  alerted: count,
  fallback: count,
  silent: count,
})

function lockouts(db: AppDb, today: string) {
  return rows(
    db,
    sql`with ${arrivedStays(today)},
    flagged as (
      select a.*,
        (not exists (select 1 from access_grant g where g.stay_id = a.id and g.confirmed_at <= a.arrival_at)
          or not exists (select 1 from guest_link l where l.stay_id = a.id and l.first_opened_at <= a.arrival_at)
          or not exists (select 1 from check_in c where c.stay_id = a.id and c.status in ('completed', 'released')
            and least(c.completed_at, c.released_at) <= a.arrival_at)) as at_risk,
        exists (select 1 from alert al where al.subject_type = 'stay' and al.subject_id = a.id
          and al.kind in (${list(WAY_IN_ALERT_KINDS)}) and al.created_at <= a.arrival_at
          and (al.created_at <= a.arrival_at - ${ALERT_LEAD_HOURS} * interval '1 hour'
            or a.created_at > a.arrival_at - ${ALERT_LEAD_HOURS} * interval '1 hour')) as alerted,
        a.fallback_shown_at is not null as fallback
      from arrived a
    )
    select month,
      count(*) filter (where at_risk) as at_risk,
      count(*) filter (where at_risk and alerted) as alerted,
      count(*) filter (where at_risk and not alerted and fallback) as fallback,
      count(*) filter (where at_risk and not alerted and not fallback) as silent
    from flagged group by month`,
    lockoutShape,
  )
}

const otherApartmentShape = z.object({ month: monthKey, shown: count })

function otherApartmentCodes(db: AppDb, today: string) {
  return rows(
    db,
    sql`with ${arrivedStays(today)}
    select a.month, count(*) as shown
    from arrived a join access_grant g on g.stay_id = a.id
    where g.first_shown_at is not null and g.apartment_id is distinct from a.apartment_id
      and g.status in ('planned', 'creating', 'confirmed') and g.revoke_held = false
    group by a.month`,
    otherApartmentShape,
  )
}

const heldShape = z.object({
  month: monthKey,
  overlapping: count,
  unreported: count,
})

function heldCodes(db: AppDb, today: string) {
  return rows(
    db,
    sql`with ${arrivedStays(today)},
    held as (
      select a.month, g.stay_id,
        exists (select 1 from access_grant o where o.access_point_id = g.access_point_id
          and o.stay_id <> g.stay_id and o.status in ('planned', 'creating', 'confirmed') and o.revoke_held = false
          and tstzrange(o.starts_at, o.ends_at) && tstzrange(g.starts_at, g.ends_at)) as overlapping
      from access_grant g join arrived a on a.id = g.stay_id
      where g.status = 'revoke_unverified' or g.revoke_held
    )
    select h.month, count(*) as overlapping,
      count(*) filter (where not exists (select 1 from alert al where al.subject_type = 'stay'
        and al.subject_id = h.stay_id and al.kind in (${list(HELD_CODE_ALERT_KINDS)}))) as unreported
    from held h where h.overlapping group by h.month`,
    heldShape,
  )
}

const guestShape = z.object({
  month: monthKey,
  guests: count,
  on_time: count,
  scanned: count,
  typed: count,
  owner: count,
})

function guestFigures(db: AppDb, today: string) {
  return rows(
    db,
    sql`with ${arrivedStays(today)}
    select a.month, count(*) as guests,
      count(*) filter (where exists (select 1 from registration r where r.guest_id = g.id and r.action = 'NEW'
        and r.status in ('exported', 'submitted')
        and r.exported_at < ((a.arrival_on + 1)::timestamp at time zone ${SOFIA_TIME_ZONE}))) as on_time,
      count(*) filter (where g.entry_method = 'scanned') as scanned,
      count(*) filter (where g.entry_method = 'typed') as typed,
      count(*) filter (where g.entry_method = 'owner') as owner
    from arrived a join guest g on g.stay_id = a.id and g.status = 'confirmed' group by a.month`,
    guestShape,
  )
}

const correctionShape = z.object({ month: monthKey, pending: count })

function corrections(db: AppDb, today: string) {
  return rows(
    db,
    sql`with ${arrivedStays(today)}
    select a.month, count(*) as pending
    from arrived a join registration r on r.stay_id = a.id
    where r.action in ('UPD', 'DEL') and r.status = 'pending' group by a.month`,
    correctionShape,
  )
}

const languageShape = z.object({
  month: monthKey,
  en: count,
  bg: count,
  none: count,
})

function checkInLanguages(db: AppDb, today: string) {
  return rows(
    db,
    sql`with ${arrivedStays(today)}
    select a.month,
      count(*) filter (where c.locale = 'en') as en,
      count(*) filter (where c.locale = 'bg') as bg,
      count(*) filter (where c.locale is null) as none
    from arrived a join check_in c on c.stay_id = a.id and c.status = 'completed' group by a.month`,
    languageShape,
  )
}

const EMPTY: ScorecardMonth = {
  month: '',
  stays: 0,
  cleanStays: 0,
  staysAtRisk: 0,
  alertedInTime: 0,
  shownFallback: 0,
  silentLockouts: 0,
  shownForOtherApartment: 0,
  heldOverlapping: 0,
  heldOverlappingUnreported: 0,
  guests: 0,
  guestsExportedOnTime: 0,
  correctionsPending: 0,
  guestsScanned: 0,
  guestsTyped: 0,
  guestsEnteredByOwner: 0,
  checkInsEnglish: 0,
  checkInsBulgarian: 0,
  checkInsNoLanguage: 0,
}

/** The scorecard, one row per month with an arrived stay, oldest first. Reads only, in one read-only transaction. */
export function loadV1Scorecard(
  deps: ScorecardDeps,
): Promise<readonly ScorecardMonth[]> {
  const today = sofiaDateOf(deps.now())
  return deps.db.transaction(
    async (tx) => {
      const path = await wholePath(tx, today)
      const lockout = await lockouts(tx, today)
      const otherApartment = await otherApartmentCodes(tx, today)
      const held = await heldCodes(tx, today)
      const guests = await guestFigures(tx, today)
      const fixes = await corrections(tx, today)
      const languages = await checkInLanguages(tx, today)
      const months = new Map<string, ScorecardMonth>()
      const update = (month: string, change: Partial<ScorecardMonth>) =>
        months.set(month, {
          ...EMPTY,
          ...months.get(month),
          ...change,
          month,
        })
      for (const row of path) {
        update(row.month, { stays: row.stays, cleanStays: row.clean })
      }
      for (const row of lockout) {
        update(row.month, {
          staysAtRisk: row.at_risk,
          alertedInTime: row.alerted,
          shownFallback: row.fallback,
          silentLockouts: row.silent,
        })
      }
      for (const row of otherApartment) {
        update(row.month, { shownForOtherApartment: row.shown })
      }
      for (const row of held) {
        update(row.month, {
          heldOverlapping: row.overlapping,
          heldOverlappingUnreported: row.unreported,
        })
      }
      for (const row of guests) {
        update(row.month, {
          guests: row.guests,
          guestsExportedOnTime: row.on_time,
          guestsScanned: row.scanned,
          guestsTyped: row.typed,
          guestsEnteredByOwner: row.owner,
        })
      }
      for (const row of fixes) {
        update(row.month, { correctionsPending: row.pending })
      }
      for (const row of languages) {
        update(row.month, {
          checkInsEnglish: row.en,
          checkInsBulgarian: row.bg,
          checkInsNoLanguage: row.none,
        })
      }
      return [...months.values()].sort((a, b) => a.month.localeCompare(b.month))
    },
    { accessMode: 'read only' },
  )
}
