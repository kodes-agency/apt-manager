// The input and output shapes of planRegistrationRows, in their own file so the per-guest planner and the
// assembler can share them without importing each other.
import type { ContentIssueKind, ContentSettings } from './esti-content'
import type { LeftOnArrivalDayRule, RoomMoveStrategy } from './open-questions'
import type { Voided } from './plan-lineage'
import type { HashKey } from './row-hash'
import type {
  EstiContent,
  ExistingRegistration,
  PlanApartment,
  PlanGuest,
  PlanStay,
  RegistrationAction,
  RowSnapshot,
} from './types'

export interface PlanInput {
  readonly stay: PlanStay
  readonly guests: readonly PlanGuest[]
  /** Every apartment, so a row at the old place of a room move can still be understood. */
  readonly apartments: readonly PlanApartment[]
  /** All registration rows of the stay, any status, with their snapshots. */
  readonly existingRows: readonly ExistingRegistration[]
  readonly settings?: ContentSettings
  /** 32 bytes: the flow passes rowHashKeyFromEnv(env). */
  readonly hashKey: HashKey
  readonly roomMoveStrategy?: RoomMoveStrategy
  readonly leftOnArrivalDayRule?: LeftOnArrivalDayRule
  readonly newId?: () => string
  readonly newRegisterUin?: () => string
}

export interface PlannedRegistration {
  readonly id: string
  readonly stayId: string
  readonly guestId: string
  readonly apartmentId: string
  /** For UPD and DEL: the place uin the entry was reported at, which a later settings correction does not change. */
  readonly placeUin: string
  readonly registerUin: string
  readonly action: RegistrationAction
  /** The hash of the row's content; for a DEL the hash of its DEL content (buildDelContent). */
  readonly rowHash: string | null
  /** What the row reports, for the snapshot columns: built values for NEW/UPD, the last reported ones for DEL. */
  readonly snapshot: RowSnapshot | null
}

export type BlockerKind =
  | ContentIssueKind
  | 'apartment_unassigned'
  | 'identity_unreadable'
  /** The booking went back to request/inquiry: exported entries are held as they are (no DEL). */
  | 'stay_unconfirmed'

/** Why a guest or stay gets no row now. Names the field (never its value, never a name). */
export interface PlanBlocker {
  readonly guestId: string | null
  readonly apartmentId: string | null
  readonly kind: BlockerKind
  /** The field at fault, e.g. 'firstName', 'guestDates', 'snapshot'; absent when the kind says it all. */
  readonly field?: string
}

/** A pending row that already says what today's data says, with the content to export it with. */
export interface ExportableRow {
  readonly registrationId: string
  readonly content: EstiContent
}

export interface RegistrationPlan {
  readonly toAdd: readonly PlannedRegistration[]
  readonly toVoid: readonly Voided[]
  readonly blockers: readonly PlanBlocker[]
  /**
   * Pending rows that need no change, with their content. Once a plan has nothing to add or void it is settled
   * and these are exactly the rows the export may put in a file (or list as corrections due).
   */
  readonly exportable: readonly ExportableRow[]
}
