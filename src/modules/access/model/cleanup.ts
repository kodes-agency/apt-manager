// The daily keypad check (architecture 7.3, "Daily checks"; decision 66): one delete for each of this
// environment's codes that no grant still wants, at most once per Sofia day, and the keypad-nearly-full alert.
// Production only (decision 75): the daily flow does not call this elsewhere.
import { sofiaDateOf } from '#/shared/sofia-time'
import type { DeviceId, ProviderCode } from '../provider'
import { isOwnCode } from './key-name'
import type { AccessSignal } from './signals'
import { ACCESS_GRANT_LIVE_STATUSES } from './code-lists'
import type { Grant, GrantStatus } from './types'

/** Assumption (P0.1 step 16 measures it; a search snippet said 100): codes one keypad holds. */
export const KEYPAD_CODE_LIMIT = 100

/** Alert when the listed codes reach this share of the limit (architecture 7.3). */
export const KEYPAD_FULL_SHARE = 0.8

/** Grants whose code the reconciler still handles: their codes are never deleted here. */
const HANDLED_STATUSES: readonly GrantStatus[] = [
  ...ACCESS_GRANT_LIVE_STATUSES,
  'revoking',
  'revoke_unverified',
]

export function isCleanupDue(lastCleanupAt: Date | null, now: Date): boolean {
  return (
    lastCleanupAt === null || sofiaDateOf(lastCleanupAt) !== sofiaDateOf(now)
  )
}

export interface CleanupInput {
  readonly codes: ReadonlyMap<DeviceId, readonly ProviderCode[]>
  readonly grants: readonly Grant[]
  readonly prefix: string
  readonly now: Date
  readonly lastCleanupAt: Date | null
}

export interface CleanupDelete {
  readonly deviceId: DeviceId
  readonly providerCodeId: string
}

/**
 * Deletes for expired and orphan codes: our prefix, and no grant the reconciler still handles has the name. That
 * covers codes of expired, revoked, cancelled and failed grants and names no grant knows. One attempt each a day.
 */
export function planDailyCleanup(
  input: CleanupInput,
): readonly CleanupDelete[] {
  if (!isCleanupDue(input.lastCleanupAt, input.now)) return []
  const handled = new Set(
    input.grants
      .filter((g) => HANDLED_STATUSES.includes(g.status))
      .map((g) => g.providerKeyName),
  )
  return [...input.codes.entries()].flatMap(([deviceId, list]) =>
    list
      .filter((c) => isOwnCode(c.name, input.prefix) && !handled.has(c.name))
      .map((c) => ({ deviceId, providerCodeId: c.id })),
  )
}

/** Keypads whose key list has reached KEYPAD_FULL_SHARE of the limit (all codes count, the owner's too). */
export function keypadSignals(
  codes: ReadonlyMap<DeviceId, readonly ProviderCode[]>,
  limit: number = KEYPAD_CODE_LIMIT,
): readonly AccessSignal[] {
  return [...codes.entries()]
    .filter(([, list]) => list.length >= limit * KEYPAD_FULL_SHARE)
    .map(([deviceId, list]) => ({
      kind: 'keypad_nearly_full',
      deviceId,
      codeCount: list.length,
      codeLimit: limit,
    }))
}
