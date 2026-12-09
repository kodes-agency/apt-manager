// The rules of a guest's problem report (product spec 3.6, architecture 7.5), pure: what a report may hold, when a
// stay may report, and the day the daily cap counts in. The text is free text: it goes to the owner's admin only,
// never into an alert, a log line or an audit row.
import { z } from 'zod'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { compareDays, sofiaDateOf, sofiaWallTime } from '#/shared/sofia-time'
import { PROBLEM_CATEGORIES } from './code-lists'

/** The longest report text, in characters after trimming. */
export const PROBLEM_MESSAGE_MAX = 2000
/** The longest owner note on a resolved report. */
export const OWNER_NOTE_MAX = 1000
/** At most this many reports per stay per Sofia calendar day; more are refused with a friendly message. */
export const MAX_REPORTS_PER_STAY_PER_DAY = 10

const message = z
  .string()
  .trim()
  .min(1)
  .max(PROBLEM_MESSAGE_MAX)
  // Postgres text cannot hold NUL.
  .refine((text) => !text.includes('\u0000'))

const reportSchema = z.strictObject({
  // The phone's outbox makes it with crypto.randomUUID(); stored lower-case so a replay always matches.
  clientId: z.uuid().transform((id) => id.toLowerCase()),
  category: z.enum(PROBLEM_CATEGORIES),
  message,
})

export type ProblemReportInput = z.infer<typeof reportSchema>

/** A report as the guest's phone sends it. Anything else (an extra field, an unknown category) is refused. */
export function parseProblemReport(
  input: unknown,
): Result<ProblemReportInput, 'invalid'> {
  const parsed = reportSchema.safeParse(input)
  return parsed.success ? ok(parsed.data) : err('invalid')
}

const noteSchema = z
  .string()
  .trim()
  .max(OWNER_NOTE_MAX)
  .refine((text) => !text.includes('\u0000'))
  .optional()

/** The owner's optional note when resolving; empty means none. */
export function parseOwnerNote(
  input: string | undefined,
): Result<string | null, 'invalid'> {
  const parsed = noteSchema.safeParse(input)
  if (!parsed.success) return err('invalid')
  return ok(
    parsed.data === undefined || parsed.data === '' ? null : parsed.data,
  )
}

/** The stay facts the reporting window needs. */
export interface ReportingStay {
  readonly status: 'pending' | 'confirmed' | 'cancelled'
  readonly noShowAt: Date | null
  readonly arrivalOn: string
}

/**
 * Reporting is open from the arrival day (Sofia) for a booked stay that is not a no-show and whose link is not held
 * (product spec 3.6: "from the arrival day until the link expires"; before that the platform chat is the channel).
 * The end is the link's expiry, which the link check enforces before this runs.
 */
export function isReportingOpen(
  stay: ReportingStay,
  held: boolean,
  now: Date,
): boolean {
  return (
    !held &&
    stay.status === 'confirmed' &&
    stay.noShowAt === null &&
    compareDays(sofiaDateOf(now), stay.arrivalOn) >= 0
  )
}

/** Midnight in Sofia of the day `now` falls on: the daily cap counts reports made since then. */
export function reportDayStart(now: Date): Date {
  return sofiaWallTime(sofiaDateOf(now), '00:00')
}
