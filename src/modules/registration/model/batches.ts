// Groups the pending rows into one batch per place, NEW rows first, and separates the corrections (UPD, DEL)
// that the CSV must not carry yet. Pure: the export flow decrypts identities and passes the finished values in.
import { CORRECTION_ID_SOURCE } from './open-questions'
import type { CorrectionIdSource } from './open-questions'
import type { EstiContent, EstiRow, RegistrationAction } from './types'

/** NEW first, so a file never corrects an entry before the portal has created it. */
const ACTION_ORDER: readonly RegistrationAction[] = ['NEW', 'UPD', 'DEL']

export interface ExportCandidate {
  readonly registrationId: string
  readonly apartmentId: string
  readonly apartmentCode: string
  readonly placeUin: string
  readonly registerUin: string
  /** The id the owner pasted on this entry's NEW row, passed on every row of the entry. */
  readonly estiRegistrationId: string | null
  readonly action: RegistrationAction
  readonly content: EstiContent
}

export interface BatchSettings {
  /** `esti.corrections_in_csv` */
  readonly correctionsInCsv: boolean
  readonly correctionIdSource?: CorrectionIdSource
}

export type ActionCounts = Readonly<Record<RegistrationAction, number>>

export interface ExportBatch {
  readonly apartmentId: string
  readonly apartmentCode: string
  readonly placeUin: string
  readonly registrationIds: readonly string[]
  readonly rows: readonly EstiRow[]
  readonly rowCount: number
  readonly counts: ActionCounts
}

/** A correction the owner makes by hand in the portal, then marks done. */
export interface CorrectionDue {
  readonly registrationId: string
  readonly apartmentId: string
  readonly placeUin: string
  readonly action: RegistrationAction
  readonly registerUin: string
}

export interface ExportPlan {
  readonly batches: readonly ExportBatch[]
  readonly correctionsDue: readonly CorrectionDue[]
}

const isCorrection = (c: ExportCandidate): boolean => c.action !== 'NEW'

/** The id for the `AccomodationRegisterUin` column (open question 4). */
function registerColumn(
  c: ExportCandidate,
  source: CorrectionIdSource,
): string {
  const useEstiId = source === 'esti_registration_id' && isCorrection(c)
  return useEstiId && c.estiRegistrationId
    ? c.estiRegistrationId
    : c.registerUin
}

function countActions(rows: readonly ExportCandidate[]): ActionCounts {
  const count = (action: RegistrationAction): number =>
    rows.filter((r) => r.action === action).length
  return { NEW: count('NEW'), UPD: count('UPD'), DEL: count('DEL') }
}

function toBatch(
  rows: readonly ExportCandidate[],
  source: CorrectionIdSource,
): ExportBatch {
  const ordered = ACTION_ORDER.flatMap((action) =>
    rows.filter((r) => r.action === action),
  )
  // Groups are never empty (they are made from the rows themselves).
  const first = ordered[0]
  return {
    apartmentId: first.apartmentId,
    apartmentCode: first.apartmentCode,
    placeUin: first.placeUin,
    registrationIds: ordered.map((r) => r.registrationId),
    rows: ordered.map((r) => ({
      action: r.action,
      registerUin: registerColumn(r, source),
      content: r.content,
    })),
    rowCount: ordered.length,
    counts: countActions(ordered),
  }
}

function groupByPlace(
  rows: readonly ExportCandidate[],
): readonly (readonly ExportCandidate[])[] {
  const groups = new Map<string, ExportCandidate[]>()
  for (const row of rows)
    groups.set(row.placeUin, [...(groups.get(row.placeUin) ?? []), row])
  return (
    [...groups.entries()]
      // Plain code-unit order: the same on every server, whatever its locale.
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, group]) => group)
  )
}

export function buildExportBatches(
  candidates: readonly ExportCandidate[],
  settings: BatchSettings,
): ExportPlan {
  const source = settings.correctionIdSource ?? CORRECTION_ID_SOURCE
  const inFile = settings.correctionsInCsv
    ? candidates
    : candidates.filter((c) => !isCorrection(c))
  const due = settings.correctionsInCsv ? [] : candidates.filter(isCorrection)
  return {
    batches: groupByPlace(inFile).map((group) => toBatch(group, source)),
    correctionsDue: due.map(
      ({ registrationId, apartmentId, placeUin, action, registerUin }) => ({
        registrationId,
        apartmentId,
        placeUin,
        action,
        registerUin,
      }),
    ),
  }
}
