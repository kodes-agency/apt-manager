// The daily keypad checks (architecture 7.3, "Daily checks", 01:30 UTC): at most once per Sofia day, one delete
// attempt for each expired or orphan code with this environment's prefix (production only, decision 75) and the
// keypad-nearly-full check; every run, the battery of the keypads of apartments with an arrival in the next days.
// Returns facts for the alerts step. Logs counts and device ids only.
import { z } from 'zod'
import {
  codePointsFor,
  keypadSignals,
  isCleanupDue,
  planDailyCleanup,
} from '#/modules/access'
import {
  listAccessPoints,
  loadReconcilerGrants,
} from '#/modules/access/index.server'
import type {
  AccessProvider,
  AccessSignal,
  DeviceId,
  ProviderCode,
  ProviderErrorKind,
} from '#/modules/access'
import { listStaysInWindow } from '#/modules/stays/index.server'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'
import {
  ACCESS_CLEANUP_KEY,
  readStateValue,
  writeStateValue,
} from '#/platform/state/integration-state'
import type { SwitchBotCalls } from '#/platform/state/integration-state'
import { saveRunCalls } from './switchbot-calls'

/** Architecture 7.3: battery is read for doors with an arrival in the next 3 days. */
export const BATTERY_LOOKAHEAD_DAYS = 3

const STOP_KINDS: ReadonlySet<ProviderErrorKind> = new Set([
  'hub_offline',
  'unauthorized',
  'rate_limited',
  'network',
])

export interface DailyAccessChecksDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly provider: AccessProvider
  readonly now: () => Date
  /** `ACCESS_CODE_PREFIX` of this environment. */
  readonly prefix: string
  /** Deletes only in production (decision 75); the keypad and battery checks run everywhere. */
  readonly cleanupEnabled: boolean
  /** Assumption (architecture 7.3): a battery at or below this percentage is low. */
  readonly batteryLowPercent: number
  /** The SwitchBot adapter's `callCount`: this run's calls are added to the day's stored total. */
  readonly callCount?: () => SwitchBotCalls
  /** SwitchBot's daily call limit, for the quota log line. */
  readonly dailyCallLimit?: number
}

export interface BatteryReading {
  readonly deviceId: DeviceId
  readonly level: number | null
}

export interface DailyAccessChecksResult {
  /** `keypad_nearly_full` facts; only meaningful when `keypadChecked`. */
  readonly signals: readonly AccessSignal[]
  /** False when the check already ran this Sofia day or the key list failed: keep earlier keypad alerts as they are. */
  readonly keypadChecked: boolean
  readonly cleanup: {
    readonly deletes: number
    readonly failures: number
  }
  readonly batteries: readonly BatteryReading[]
  readonly lowBatteries: readonly BatteryReading[]
  readonly providerError: ProviderErrorKind | null
  /** Whether this run called SwitchBot at all (false when the keypad check already ran today and no arrival is near). */
  readonly switchBotCalled: boolean
}

const cleanupSchema = z.object({ at: z.iso.datetime() })

interface KeypadOutcome {
  readonly signals: readonly AccessSignal[]
  readonly checked: boolean
  readonly deletes: number
  readonly failures: number
  readonly providerError: ProviderErrorKind | null
  readonly called: boolean
}

async function deleteOnce(
  deps: DailyAccessChecksDeps,
  codes: ReadonlyMap<DeviceId, readonly ProviderCode[]>,
  lastCleanupAt: Date | null,
  now: Date,
): Promise<Omit<KeypadOutcome, 'signals' | 'checked' | 'called'>> {
  if (!deps.cleanupEnabled)
    return { deletes: 0, failures: 0, providerError: null }
  const grants = await loadReconcilerGrants(deps.db, deps.cipher, { now })
  const planned = planDailyCleanup({
    codes,
    grants,
    prefix: deps.prefix,
    now,
    lastCleanupAt,
  })
  const start: Omit<KeypadOutcome, 'signals' | 'checked' | 'called'> = {
    deletes: 0,
    failures: 0,
    providerError: null,
  }
  let outcome = start
  for (const d of planned) {
    if (outcome.providerError !== null && STOP_KINDS.has(outcome.providerError))
      break
    const result = await deps.provider.deleteCode(d.deviceId, d.providerCodeId)
    outcome = result.ok
      ? { ...outcome, deletes: outcome.deletes + 1 }
      : {
          ...outcome,
          failures: outcome.failures + 1,
          providerError: result.error.kind,
        }
  }
  return outcome
}

async function keypadStep(
  deps: DailyAccessChecksDeps,
  now: Date,
): Promise<KeypadOutcome> {
  const stored = await readStateValue(
    deps.db,
    ACCESS_CLEANUP_KEY,
    cleanupSchema,
  )
  const lastCleanupAt = stored === null ? null : new Date(stored.at)
  const skipped = { signals: [], checked: false, deletes: 0, failures: 0 }
  if (!isCleanupDue(lastCleanupAt, now))
    return { ...skipped, providerError: null, called: false }
  const listed = await deps.provider.listCodes()
  if (!listed.ok)
    return { ...skipped, providerError: listed.error.kind, called: true }
  const deleted = await deleteOnce(deps, listed.value, lastCleanupAt, now)
  await writeStateValue(deps.db, ACCESS_CLEANUP_KEY, { at: now.toISOString() })
  return {
    signals: keypadSignals(listed.value),
    checked: true,
    called: true,
    ...deleted,
  }
}

/** Keypads of apartments (and shared doors) with a booked arrival from today to BATTERY_LOOKAHEAD_DAYS ahead. */
async function devicesWithArrivals(
  deps: DailyAccessChecksDeps,
  now: Date,
): Promise<readonly DeviceId[]> {
  const today = sofiaDateOf(now)
  const last = addDays(today, BATTERY_LOOKAHEAD_DAYS)
  const stays = await listStaysInWindow(deps.db, deps.cipher, {
    fromDay: today,
    toDay: last,
  })
  if (!stays.ok) throw new Error('Battery stay window is invalid')
  const points = await listAccessPoints(deps.db)
  const devices = stays.value
    .filter(
      (s) =>
        s.status === 'confirmed' &&
        s.noShowAt === null &&
        s.arrivalOn >= today &&
        s.arrivalOn <= last,
    )
    .flatMap((s) =>
      s.apartmentId === null ? [] : codePointsFor(s.apartmentId, points),
    )
    .map((p) => p.providerDeviceId)
  return [...new Set(devices)]
}

async function batteryStep(
  deps: DailyAccessChecksDeps,
  now: Date,
): Promise<{
  readonly readings: readonly BatteryReading[]
  readonly providerError: ProviderErrorKind | null
  readonly called: boolean
}> {
  const devices = await devicesWithArrivals(deps, now)
  let readings: readonly BatteryReading[] = []
  let providerError: ProviderErrorKind | null = null
  for (const deviceId of devices) {
    const result = await deps.provider.getBattery(deviceId)
    if (result.ok) {
      readings = [...readings, { deviceId, level: result.value }]
      continue
    }
    providerError = result.error.kind
    if (STOP_KINDS.has(providerError)) break
  }
  return { readings, providerError, called: devices.length > 0 }
}

export async function runDailyAccessChecks(
  deps: DailyAccessChecksDeps,
): Promise<DailyAccessChecksResult> {
  const now = deps.now()
  const callsBefore = deps.callCount?.() ?? null
  const keypad = await keypadStep(deps, now)
  const battery =
    keypad.providerError !== null && STOP_KINDS.has(keypad.providerError)
      ? { readings: [], providerError: null, called: false }
      : await batteryStep(deps, now)
  const lowBatteries = battery.readings.filter(
    (r) => r.level !== null && r.level <= deps.batteryLowPercent,
  )
  if (deps.callCount !== undefined && callsBefore !== null) {
    await saveRunCalls(deps.db, {
      before: callsBefore,
      after: deps.callCount(),
      providerError: keypad.providerError ?? battery.providerError,
      dailyCallLimit: deps.dailyCallLimit ?? null,
      flow: 'daily-access-checks',
    })
  }
  logInfo('access_daily_checks', {
    keypadChecked: keypad.checked,
    deletes: keypad.deletes,
    deleteFailures: keypad.failures,
    batteriesRead: battery.readings.length,
    lowBatteries: lowBatteries.length,
    providerError: keypad.providerError ?? battery.providerError ?? 'none',
  })
  return {
    signals: keypad.signals,
    keypadChecked: keypad.checked,
    cleanup: { deletes: keypad.deletes, failures: keypad.failures },
    batteries: battery.readings,
    lowBatteries,
    providerError: keypad.providerError ?? battery.providerError,
    switchBotCalled: keypad.called || battery.called,
  }
}
