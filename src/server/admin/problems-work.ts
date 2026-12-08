// The problems page (/admin/problems) and the problem part of the stay page: open reports first, then resolved ones,
// the text behind an audited "Read" (problem_report_viewed), and "Resolve" with an optional note, which also resolves
// the report's alert. Plain functions; problems.ts wraps them in admin server functions.
import {
  listProblemsForAdmin,
  listStayProblemsForAdmin,
  readProblemText,
  resolveProblemByOwner,
} from '#/flows/problem-admin'
import type { AdminProblemItem, ProblemText } from '#/flows/problem-admin'
import type { AppServices } from '#/flows/services'
import { sofiaDateOf } from '#/shared/sofia-time'

export interface ProblemsView {
  readonly open: readonly AdminProblemItem[]
  readonly resolved: readonly AdminProblemItem[]
  /** Sofia today: the page writes a stay's year only when it is not this year. */
  readonly today: string
}

export async function loadProblemsView(
  services: AppServices,
): Promise<ProblemsView> {
  const all = await listProblemsForAdmin(services.db)
  return {
    open: all.filter((p) => p.status === 'open'),
    resolved: all.filter((p) => p.status === 'resolved'),
    today: sofiaDateOf(services.now()),
  }
}

export function loadStayProblems(
  services: AppServices,
  stayId: string,
): Promise<readonly AdminProblemItem[]> {
  return listStayProblemsForAdmin(services.db, stayId)
}

export type ProblemTextAnswer =
  ({ readonly kind: 'ok' } & ProblemText) | { readonly kind: 'not_found' }

/** The report's text for the owner; audited by the flow on every call. */
export async function openProblemText(
  services: AppServices,
  reportId: string,
): Promise<ProblemTextAnswer> {
  const read = await readProblemText(services.db, { reportId })
  return read.ok ? { kind: 'ok', ...read.value } : { kind: 'not_found' }
}

export type ResolveProblemOutcome = 'resolved' | 'not_found' | 'invalid'

export async function resolveProblemFromAdmin(
  services: AppServices,
  input: { readonly reportId: string; readonly ownerNote?: string },
): Promise<ResolveProblemOutcome> {
  const result = await resolveProblemByOwner(services.db, {
    reportId: input.reportId,
    ownerNote: input.ownerNote ?? null,
    now: services.now(),
  })
  return result.ok ? 'resolved' : result.error
}

export type { AdminProblemItem } from '#/flows/problem-admin'
