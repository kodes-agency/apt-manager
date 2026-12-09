// Stores the SwitchBot calls of one flow run (architecture 7.3 step 7): the adapter counts in memory, the flow reads
// that count before and after its run and adds the difference to the day's stored total. An `unauthorized` stop with
// the stored total near the daily limit is most likely the quota running out, not bad credentials: it is logged as
// such (there is no alert kind for it; `switchbot_calls_high` warns at half the limit).
import type { ProviderErrorKind } from '#/modules/access'
import type { AppDb } from '#/platform/db/client'
import { logError } from '#/platform/log'
import { addSwitchBotCalls } from '#/platform/state/integration-state'
import type { SwitchBotCalls } from '#/platform/state/integration-state'

/** Assumption: stored calls at or above this share of the daily limit make an `unauthorized` stop a quota stop. */
export const QUOTA_NEAR_SHARE = 0.9

/** The calls between two readings of the adapter's count; after a UTC midnight, those of the new day only. */
export function callsBetween(
  before: SwitchBotCalls,
  after: SwitchBotCalls,
): number {
  const delta =
    after.day === before.day ? after.calls - before.calls : after.calls
  return Math.max(0, delta)
}

export interface RunCalls {
  readonly before: SwitchBotCalls
  readonly after: SwitchBotCalls
  readonly providerError: ProviderErrorKind | null
  readonly dailyCallLimit: number | null
  /** The flow, for the log line. */
  readonly flow: string
}

/** Adds the run's calls to the day's stored total and returns that total. */
export async function saveRunCalls(
  db: AppDb,
  run: RunCalls,
): Promise<SwitchBotCalls> {
  const stored = await addSwitchBotCalls(
    db,
    run.after.day,
    callsBetween(run.before, run.after),
  )
  const limit = run.dailyCallLimit
  if (
    run.providerError === 'unauthorized' &&
    limit !== null &&
    stored.calls >= limit * QUOTA_NEAR_SHARE
  ) {
    logError('switchbot_quota_exhausted', null, {
      flow: run.flow,
      day: stored.day,
      calls: stored.calls,
      dailyLimit: limit,
    })
  }
  return stored
}
