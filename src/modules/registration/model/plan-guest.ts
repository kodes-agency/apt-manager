// The registration plan for ONE guest of a stay: where they should be registered now (or removed, or held as they
// are), and for each place the rows to add, the rows to void and the pending rows that are ready to export.
import { newId } from '#/shared/ids'
import { buildDelContent, buildEstiRow } from './esti-content'
import type { ContentIssue } from './esti-content'
import { LEFT_ON_ARRIVAL_DAY_RULE } from './open-questions'
import {
  byCreation,
  planLineage,
  planRemoval,
  portalEntry,
} from './plan-lineage'
import type { Draft, LineageResult, Voided } from './plan-lineage'
import type { ExportableRow, PlanBlocker, PlanInput } from './plan-types'
import { hashContent } from './row-hash'
import { guestStretch } from './stretch'
import type {
  EstiContent,
  ExistingRegistration,
  PlanGuest,
  RowSnapshot,
} from './types'

export type PlaceDraft = Draft & {
  readonly apartmentId: string
  readonly placeUin: string
  readonly snapshot: RowSnapshot | null
  readonly content: EstiContent
}

export interface GuestPlan {
  readonly drafts: readonly PlaceDraft[]
  readonly toVoid: readonly Voided[]
  readonly blockers: readonly PlanBlocker[]
  readonly exportable: readonly ExportableRow[]
}

type Disposition =
  | { readonly kind: 'register'; readonly apartmentId: string }
  /** Cancelled, a no-show, or the guest never came: DEL what the portal has. */
  | { readonly kind: 'remove' }
  /** The stay may still happen but cannot be registered now: keep what the portal has, void what is pending. */
  | { readonly kind: 'hold' }

/**
 * Only a cancellation, a no-show or "never came" removes a guest. A booking back in request/inquiry (`pending`,
 * M3), a stay in the virtual room, and a guest back in draft (L4) are held: no DEL while the stay may still happen.
 */
function dispositionOf(input: PlanInput, guest: PlanGuest): Disposition {
  const { stay } = input
  if (stay.status === 'cancelled' || stay.isNoShow) return { kind: 'remove' }
  if (stay.status !== 'confirmed' || stay.apartmentId === null)
    return { kind: 'hold' }
  if (guest.status !== 'confirmed') return { kind: 'hold' }
  const stretch = guestStretch(stay, guest)
  if (!stretch.ok) return { kind: 'register', apartmentId: stay.apartmentId }
  if (stretch.value.kind === 'not_arrived') return { kind: 'remove' }
  const rule = input.leftOnArrivalDayRule ?? LEFT_ON_ARRIVAL_DAY_RULE
  return rule === 'del' && stretch.value.leftOnArrivalDay
    ? { kind: 'remove' }
    : { kind: 'register', apartmentId: stay.apartmentId }
}

const EMPTY: GuestPlan = {
  drafts: [],
  toVoid: [],
  blockers: [],
  exportable: [],
}

function mergePlans(plans: readonly GuestPlan[]): GuestPlan {
  return {
    drafts: plans.flatMap((p) => p.drafts),
    toVoid: plans.flatMap((p) => p.toVoid),
    blockers: plans.flatMap((p) => p.blockers),
    exportable: plans.flatMap((p) => p.exportable),
  }
}

function blocked(
  guestId: string,
  apartmentId: string,
  issue: ContentIssue,
): GuestPlan {
  const blocker: PlanBlocker =
    issue.field === undefined
      ? { guestId, apartmentId, kind: issue.kind }
      : { guestId, apartmentId, kind: issue.kind, field: issue.field }
  return { ...EMPTY, blockers: [blocker] }
}

/** Held: nothing is added and only rows no file has carried yet are voided (re-planned once it can go ahead). */
function holdPlan(rows: readonly ExistingRegistration[]): GuestPlan {
  return {
    ...EMPTY,
    toVoid: rows
      .filter((row) => row.status === 'pending')
      .map((row) => ({ id: row.id, reason: 'no_longer_needed' as const })),
  }
}

/**
 * An entry (register uin) can move with a UPD at a new place (upd_at_new_place). Its rows up to its latest
 * reported row then belong to that row's place, so the old place is finished and is never deleted later (M1).
 * Pending rows after it keep their own place: until a move is reported, the entry still lives where it was.
 */
function withLineagePlaces(
  rows: readonly ExistingRegistration[],
): readonly ExistingRegistration[] {
  const reported = rows.filter((row) => row.status !== 'pending')
  // Later rows overwrite earlier ones, so each uin maps to its latest reported row.
  const home = new Map(
    [...reported].sort(byCreation).map((row) => [row.registerUin, row]),
  )
  return rows.map((row) => {
    const latest = home.get(row.registerUin)
    const belongsHome = latest !== undefined && byCreation(row, latest) <= 0
    return belongsHome ? { ...row, apartmentId: latest.apartmentId } : row
  })
}

function placed(
  result: LineageResult,
  base: Omit<PlaceDraft, keyof Draft>,
): GuestPlan {
  return {
    drafts: result.toAdd.map((d) => ({ ...d, ...base })),
    toVoid: result.toVoid,
    blockers: [],
    exportable: result.kept
      ? [{ registrationId: result.kept.id, content: base.content }]
      : [],
  }
}

interface PlaceContext {
  readonly input: PlanInput
  readonly guest: PlanGuest
  readonly apartmentId: string
  /** The guest's rows at this place (lineage-mapped), any status but void. */
  readonly rows: readonly ExistingRegistration[]
}

/**
 * A place the guest should not be at: void what is pending, DEL the entry the portal has. The DEL goes to the
 * place uin the entry was reported at (M5) and hashes its own content (M1).
 */
function planOldPlace(ctx: PlaceContext): GuestPlan {
  const { input, guest, apartmentId, rows } = ctx
  const entry = portalEntry(rows)
  const voidOnly = (): GuestPlan => ({
    ...EMPTY,
    toVoid: planRemoval({ rows, delHash: null }).toVoid,
  })
  if (!entry) return voidOnly()
  // Rows are always made with a snapshot; one without cannot say what to delete, so the owner is told.
  if (entry.snapshot === null)
    return mergePlans([
      voidOnly(),
      blocked(guest.id, apartmentId, {
        kind: 'invalid_value',
        field: 'snapshot',
      }),
    ])
  const floor = input.apartments.find((a) => a.id === apartmentId)?.floor
  const content = buildDelContent({
    guest,
    snapshot: entry.snapshot,
    placeUin: entry.placeUin,
    floor: floor ?? null,
    settings: input.settings,
  })
  if (!content.ok)
    return mergePlans([
      voidOnly(),
      blocked(guest.id, apartmentId, content.error),
    ])
  const result = planRemoval({
    rows,
    delHash: hashContent(content.value, input.hashKey),
  })
  return placed(result, {
    apartmentId,
    placeUin: entry.placeUin,
    snapshot: entry.snapshot,
    content: content.value,
  })
}

/** The place the guest should be registered at: NEW, UPD or nothing; a content problem only reports a blocker. */
function planCurrentPlace(ctx: PlaceContext): GuestPlan {
  const { input, guest, apartmentId, rows } = ctx
  const apartment = input.apartments.find((a) => a.id === apartmentId)
  if (!apartment)
    return blocked(guest.id, apartmentId, { kind: 'place_uin_missing' })
  const entry = portalEntry(rows)
  // An entry stays at the place uin it was reported at; a corrected setting applies to new entries only (M5).
  const place = entry ? { ...apartment, placeUin: entry.placeUin } : apartment
  const built = buildEstiRow({
    stay: input.stay,
    guest,
    apartment: place,
    settings: input.settings,
    frozen: entry?.snapshot ?? null,
  })
  if (!built.ok) return blocked(guest.id, apartmentId, built.error)
  const result = planLineage({
    rows,
    desiredHash: hashContent(built.value.content, input.hashKey),
    newRegisterUin: input.newRegisterUin ?? newId,
  })
  return placed(result, {
    apartmentId,
    placeUin: built.value.content.placeUin,
    snapshot: built.value.snapshot,
    content: built.value.content,
  })
}

/** Distinct places of the rows, in order of first appearance. */
function placesOf(rows: readonly ExistingRegistration[]): readonly string[] {
  return [...new Set(rows.map((row) => row.apartmentId))]
}

export function planGuest(input: PlanInput, guest: PlanGuest): GuestPlan {
  const rows = input.existingRows.filter(
    (row) => row.guestId === guest.id && row.status !== 'void',
  )
  const disposition = dispositionOf(input, guest)
  if (disposition.kind === 'hold') return holdPlan(rows)
  const lineageRows = withLineagePlaces(rows)
  const at = (apartmentId: string): PlaceContext => ({
    input,
    guest,
    apartmentId,
    rows: lineageRows.filter((row) => row.apartmentId === apartmentId),
  })
  if (disposition.kind === 'remove')
    return mergePlans(placesOf(lineageRows).map((id) => planOldPlace(at(id))))
  const current = planCurrentPlace(at(disposition.apartmentId))
  // H1: while the new place is blocked, the old entry stays as it is: no DEL until the move can be registered.
  const isBlocked = current.blockers.length > 0
  const old = placesOf(lineageRows)
    .filter((id) => id !== disposition.apartmentId)
    .map((id) => (isBlocked ? holdPlan(at(id).rows) : planOldPlace(at(id))))
  // Removals first, so a move reads "DEL old, then NEW new".
  return mergePlans([...old, current])
}
