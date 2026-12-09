// The one rule for "the export may carry this row today", in two forms that must agree: the TypeScript check the
// export, the ЕСТИ page and the stay page use, and the SQL fragment the stays list uses (one query for the whole list).
// A test (esti-due-rule.db.test.ts) runs both on the same cases.
import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { RegistrationRecord } from '#/modules/registration/index.server'
import { compareDays } from '#/shared/sofia-time'

/**
 * ASSUMPTION (open question 17): a NEW row goes in a file only from its own arrival day (Sofia), so a guest who
 * checked in online days ahead is not reported before being accommodated. Corrections are never held back.
 */
export type NewRowExportRule = 'from_arrival_day' | 'any_day'
export const NEW_ROW_EXPORT_RULE: NewRowExportRule = 'from_arrival_day'

/** Whether the export takes this pending row today: a NEW row from its arrival day (Sofia), a correction any day. */
export function isRowDueForExport(
  row: Pick<RegistrationRecord, 'action' | 'snapshot'>,
  today: string,
): boolean {
  if (NEW_ROW_EXPORT_RULE === 'any_day' || row.action !== 'NEW') return true
  const arrivalOn = row.snapshot?.arrivalOn
  return arrivalOn === undefined || compareDays(arrivalOn, today) <= 0
}

/**
 * `isRowDueForExport` as SQL on a `registration` row aliased `r`. A row whose snapshot is incomplete (any of the six
 * snapshot columns empty) reads back as no snapshot, which the TypeScript rule treats as due, so this does too.
 */
export function rowDueForExportSql(today: string): SQL {
  if (NEW_ROW_EXPORT_RULE === 'any_day') return sql`true`
  return sql`(r.action <> 'NEW' or r.arrival_on is null or r.departure_on is null or r.check_in_at is null
    or r.check_out_at is null or r.room is null or r.avg_night_price is null or r.arrival_on <= ${today}::date)`
}
