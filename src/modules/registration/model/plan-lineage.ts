// The rules for ONE guest at ONE place: given the rows already there and what the data says now, which rows are
// no longer needed and which single row (if any) must be added. Rows are never edited, only voided or added.
import type {
  ExistingRegistration,
  RegistrationAction,
  RegistrationVoidReason,
} from './types'

export interface Draft {
  readonly action: RegistrationAction
  readonly registerUin: string
  readonly rowHash: string | null
}

/** The `void_reason` values; the list lives in the registration schema. */
export type VoidReason = RegistrationVoidReason

export interface Voided {
  readonly id: string
  readonly reason: VoidReason
}

export interface LineageResult {
  readonly toAdd: readonly Draft[]
  readonly toVoid: readonly Voided[]
  /** The pending row that already says what the data says now (exportable as it is), if any. */
  readonly kept: ExistingRegistration | null
}

/** Oldest first; 0 for rows made at the same instant (the sort is stable, so input order then decides). */
export function byCreation(
  a: Pick<ExistingRegistration, 'createdAt'>,
  b: Pick<ExistingRegistration, 'createdAt'>,
): number {
  return a.createdAt.getTime() - b.createdAt.getTime()
}

function liveRows(
  rows: readonly ExistingRegistration[],
): readonly ExistingRegistration[] {
  return rows.filter((row) => row.status !== 'void').sort(byCreation)
}

const isReported = (row: ExistingRegistration): boolean =>
  row.status !== 'pending' && row.status !== 'void'

/**
 * The row that says what the portal holds for this guest here: the latest reported row, if it is not a DEL and the
 * entry's NEW was reported too. A reported UPD or DEL whose NEW is back in pending (its batch was discarded, H2)
 * did nothing in the portal, so it never counts as an entry, and the guest is registered afresh.
 */
export function portalEntry(
  rows: readonly ExistingRegistration[],
): ExistingRegistration | undefined {
  const reported = liveRows(rows).filter(isReported)
  const last = reported.at(-1)
  if (last === undefined || last.action === 'DEL') return undefined
  const created = reported.some(
    (row) => row.action === 'NEW' && row.registerUin === last.registerUin,
  )
  return created ? last : undefined
}

/**
 * The register uin for a new entry: the newest row's, unless that row is a DEL the portal already has, because a
 * deleted entry cannot be revived and the guest then starts a new one.
 */
function newEntryUin(
  live: readonly ExistingRegistration[],
  fresh: () => string,
): string {
  const newest = live.at(-1)
  const entryDeleted = newest?.action === 'DEL' && isReported(newest)
  return newest && !entryDeleted ? newest.registerUin : fresh()
}

function voidAllExcept(
  pending: readonly ExistingRegistration[],
  kept: ExistingRegistration | null,
  reasonOf: (row: ExistingRegistration) => VoidReason,
): readonly Voided[] {
  return pending
    .filter((row) => row !== kept)
    .map((row) => ({ id: row.id, reason: reasonOf(row) }))
}

const pendingOf = (
  live: readonly ExistingRegistration[],
): readonly ExistingRegistration[] =>
  live.filter((row) => row.status === 'pending')

export interface LineageInput {
  /** Rows of this guest at this place, in any order. */
  readonly rows: readonly ExistingRegistration[]
  /** The hash of what the data says now. */
  readonly desiredHash: string
  readonly newRegisterUin: () => string
}

/** The guest should be registered here with content hashing to `desiredHash`: NEW, UPD or nothing. */
export function planLineage(input: LineageInput): LineageResult {
  const live = liveRows(input.rows)
  const pending = pendingOf(live)
  const entry = portalEntry(live)
  const { desiredHash } = input
  const reasonOf = (row: ExistingRegistration): VoidReason =>
    row.action === 'DEL' ? 'cancellation_undone' : 'values_changed'
  if (entry && entry.rowHash === desiredHash) {
    // Nothing changed since the portal last heard of it: any pending correction is moot.
    return {
      toAdd: [],
      toVoid: voidAllExcept(pending, null, reasonOf),
      kept: null,
    }
  }
  const wanted: RegistrationAction = entry ? 'UPD' : 'NEW'
  const kept =
    pending.find(
      (row) =>
        row.action === wanted &&
        row.rowHash === desiredHash &&
        (entry === undefined || row.registerUin === entry.registerUin),
    ) ?? null
  const toVoid = voidAllExcept(pending, kept, reasonOf)
  if (kept) return { toAdd: [], toVoid, kept }
  const registerUin = entry
    ? entry.registerUin
    : newEntryUin(live, input.newRegisterUin)
  return {
    toAdd: [{ action: wanted, registerUin, rowHash: desiredHash }],
    toVoid,
    kept: null,
  }
}

export interface RemovalInput {
  /** Rows of this guest at this place, in any order. */
  readonly rows: readonly ExistingRegistration[]
  /** The hash of the DEL content (buildDelContent), or null when it cannot be built now (a blocker says why). */
  readonly delHash: string | null
}

/**
 * The guest should not be registered here: void what is pending; DEL what the portal has. A pending DEL is kept
 * while it still says the same thing; while the DEL content is blocked nothing is added and a pending DEL waits.
 */
export function planRemoval(input: RemovalInput): LineageResult {
  const live = liveRows(input.rows)
  const pending = pendingOf(live)
  const entry = portalEntry(live)
  const reasonOf = (row: ExistingRegistration): VoidReason =>
    row.action === 'DEL' ? 'values_changed' : 'no_longer_needed'
  if (!entry)
    return {
      toAdd: [],
      toVoid: voidAllExcept(pending, null, () => 'no_longer_needed'),
      kept: null,
    }
  const { delHash } = input
  const kept =
    pending.find(
      (row) =>
        row.action === 'DEL' &&
        row.registerUin === entry.registerUin &&
        (delHash === null || row.rowHash === delHash),
    ) ?? null
  const toVoid = voidAllExcept(pending, kept, reasonOf)
  if (kept || delHash === null)
    return { toAdd: [], toVoid, kept: delHash === null ? null : kept }
  return {
    toAdd: [
      { action: 'DEL', registerUin: entry.registerUin, rowHash: delHash },
    ],
    toVoid,
    kept: null,
  }
}
