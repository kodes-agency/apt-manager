// Turns the door-code, chat-send and link write-back results into the alerts step's input: the facts that hold now, plus the
// kinds and keys this run could not judge (their open alerts stay open instead of being resolved by absence). Pure;
// the job runner calls it between `reconcileAccess` / `runDailyAccessChecks` / `writeBackLinks` and
// `raiseAlertsFrom`, passing the input itself as the options: `raiseAlertsFrom(source, input.facts, deps, input)`.
import { stayAlertKey } from '#/modules/alerts'
import type { AlertKind } from '#/modules/alerts'
import type { LinkFailureSignal } from '#/modules/guest-links'
import type { DailyAccessChecksResult } from './daily-access-checks'
import type {
  AccessFact,
  CodeChatFailedFact,
  DailyAccessFact,
} from './raise-alerts'
import { SOURCE_KINDS } from './raise-alerts'
import type { ReconcileAccessResult } from './reconcile-access'
import type { SendCodeMessagesResult } from './send-code-message'
import type { WriteBackResult } from './write-back-links'

/** The facts plus the `raiseAlertsFrom` options; it can be passed as those options as it is. */
export interface AlertInput<TFact> {
  readonly facts: readonly TFact[]
  readonly uncheckedKinds: readonly AlertKind[]
  /** Dedupe keys this run could not judge. */
  readonly uncheckedKeys?: readonly string[]
  /** Keypads that answered this run: only their apartments' `device_offline` alerts may resolve. */
  readonly answeredDeviceIds?: readonly string[]
}

/** Kinds only the key list can confirm or clear (a PIN mismatch, a keypad gone from the list). */
const KEY_LIST_KINDS: readonly AlertKind[] = [
  'device_missing',
  'code_unconfirmed',
]

function deviceOfflineFacts(result: ReconcileAccessResult): AccessFact[] {
  const { providerError, providerErrorDeviceId } = result
  if (providerErrorDeviceId === null) return []
  if (providerError !== 'hub_offline' && providerError !== 'device_offline')
    return []
  return [
    {
      kind: 'device_offline',
      deviceId: providerErrorDeviceId,
      device: providerError === 'hub_offline' ? 'hub' : 'keypad',
    },
  ]
}

/**
 * `device_offline` is never resolved by absence as a whole kind: one keypad answering says nothing about another
 * apartment's hub. It is judged per device through `answeredDeviceIds` instead.
 */
function reconcileUnchecked(result: ReconcileAccessResult): AlertKind[] {
  if (result.diffConflict) return [...SOURCE_KINDS.reconcile_access]
  const callsJudged =
    result.switchbotCalls !== null && result.switchbotCallLimit !== null
  return [
    ...(result.keyListRead ? [] : KEY_LIST_KINDS),
    'device_offline',
    ...(callsJudged ? [] : (['switchbot_calls_high'] as const)),
  ]
}

/** Stored SwitchBot calls of the day at or above this share of the daily limit raise `switchbot_calls_high`. */
export const SWITCHBOT_CALLS_HIGH_SHARE = 0.5

/** The day's stored calls at half the limit or more; a new UTC day has its own key, so the old alert resolves. */
function callsHighFacts(result: ReconcileAccessResult): AccessFact[] {
  const { switchbotCalls: stored, switchbotCallLimit: limit } = result
  if (stored === null || limit === null) return []
  if (stored.calls < limit * SWITCHBOT_CALLS_HIGH_SHARE) return []
  return [
    {
      kind: 'switchbot_calls_high',
      day: stored.day,
      callsToday: stored.calls,
      dailyLimit: limit,
    },
  ]
}

export function reconcileAlertInput(
  result: ReconcileAccessResult,
): AlertInput<AccessFact> {
  return {
    facts: [
      ...result.signals,
      ...result.codeChanges.map((change): AccessFact => ({
        kind: 'code_changed',
        stayId: change.stayId,
        withinProtectionWindow: change.urgent,
      })),
      ...deviceOfflineFacts(result),
      ...callsHighFacts(result),
    ],
    uncheckedKinds: reconcileUnchecked(result),
    answeredDeviceIds: result.answeredDeviceIds,
  }
}

/**
 * The link write-back's input: the failures are the facts; a stay the run could not judge keeps its
 * `link_not_written` alert, and a full list (links beyond the limit not read) keeps them all.
 */
export function linkWriteAlertInput(
  result: WriteBackResult,
): AlertInput<LinkFailureSignal> {
  return {
    facts: result.failures,
    uncheckedKinds: result.listFull ? ['link_not_written'] : [],
    uncheckedKeys: result.unjudgedStayIds.map((stayId) =>
      stayAlertKey('link_not_written', stayId),
    ),
  }
}

export function dailyAccessAlertInput(
  result: DailyAccessChecksResult,
): AlertInput<DailyAccessFact> {
  const batteriesJudged =
    result.batteries.length > 0 && result.providerError === null
  return {
    facts: [
      ...result.signals.flatMap((s): DailyAccessFact[] =>
        s.kind === 'keypad_nearly_full' ? [s] : [],
      ),
      ...result.lowBatteries.map((r): DailyAccessFact => ({
        kind: 'battery_low',
        deviceId: r.deviceId,
      })),
    ],
    uncheckedKinds: [
      ...(result.keypadChecked ? [] : (['keypad_nearly_full'] as const)),
      ...(batteriesJudged ? [] : (['battery_low'] as const)),
    ],
  }
}

/**
 * The chat send's input: each stay whose code the step gave up sending is a `code_chat_failed` fact; a stay the run
 * could not judge keeps its alert, and a run narrowed to some stays judges no other.
 */
export function chatAlertInput(
  result: SendCodeMessagesResult,
): AlertInput<CodeChatFailedFact> {
  return {
    facts: result.gaveUp.map((stayId) => ({
      kind: 'code_chat_failed',
      stayId,
    })),
    uncheckedKinds: result.allStaysJudged ? [] : ['code_chat_failed'],
    uncheckedKeys: result.unjudgedStayIds.map((stayId) =>
      stayAlertKey('code_chat_failed', stayId),
    ),
  }
}
