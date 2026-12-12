// Making a new grant: its key name, its PIN (reused from the grant it replaces where allowed, decision 67) and the
// owner's "New door code" (decision 98), which always gets a fresh PIN and bypasses protection.
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { applyGrantEvent, wasSent } from './grant-state'
import type { GrantEvent, GrantRules, TransitionError } from './grant-state'
import { nextKeyName } from './key-name'
import { generatePin, reusablePin } from './pin'
import type { PinError, PinRandom } from './pin'
import { isProtected, wasShown } from './timing'
import { ACCESS_GRANT_LIVE_STATUSES } from './code-lists'
import type {
  AccessStay,
  CodeWindow,
  DeviceId,
  Grant,
  GrantStatus,
} from './types'

/** A grant to insert with status `planned`; the start is clamped only when it is sent (reconcile.ts). */
export interface NewGrant {
  readonly id: string
  readonly stayId: string
  readonly accessPointId: string
  readonly apartmentId: string
  readonly deviceId: DeviceId
  readonly replacesGrantId: string | null
  readonly providerKeyName: string
  readonly pin: string
  readonly startsAt: Date
  readonly endsAt: Date
}

/** A shown PIN changed: the owner gets a ready chat message, urgent within the protection window (decision 67). */
export interface PinChange {
  readonly replacedGrantId: string
  readonly urgent: boolean
}

export interface GrantTarget {
  readonly accessPointId: string
  readonly apartmentId: string
  readonly deviceId: DeviceId
  readonly window: CodeWindow
}

export interface PlanGrantInput {
  readonly id: string
  readonly stay: Pick<AccessStay, 'id' | 'shortId'>
  readonly target: GrantTarget
  readonly replaced: Grant | null
  /** Every key name the stay's grants ever had, plus names given out earlier in this run. */
  readonly usedKeyNames: readonly string[]
  /** PINs on the target keypad, including the replaced grant's if it is on the same keypad. */
  readonly takenPins: ReadonlySet<string>
  readonly prefix: string
  readonly pinLength: number
  readonly protectHours: number
  readonly random: PinRandom
  readonly now: Date
}

export interface PlannedGrant {
  readonly grant: NewGrant
  readonly pinChange: PinChange | null
}

/** Grants whose PIN may still be on (or reach) a keypad; a new PIN must not clash with them. */
const PIN_HOLDING_STATUSES: readonly GrantStatus[] = [
  ...ACCESS_GRANT_LIVE_STATUSES,
  'revoking',
  'revoke_unverified',
  'failed',
]

/** PINs on a keypad according to the grants (decrypted by the caller). */
export function takenPinsOn(
  deviceId: DeviceId,
  grants: readonly Grant[],
): ReadonlySet<string> {
  return new Set(
    grants
      .filter(
        (g) =>
          g.deviceId === deviceId && PIN_HOLDING_STATUSES.includes(g.status),
      )
      .flatMap((g) => (g.pin ? [g.pin] : [])),
  )
}

function choosePin(input: PlanGrantInput): Result<string, PinError> {
  const { replaced, target, takenPins } = input
  if (replaced) {
    const ownPinHere =
      replaced.deviceId === target.deviceId ? replaced.pin : null
    const byOthers = new Set([...takenPins].filter((p) => p !== ownPinHere))
    const kept = reusablePin(replaced, target.accessPointId, byOthers)
    if (kept) return ok(kept)
  }
  return generatePin({
    length: input.pinLength,
    random: input.random,
    taken: takenPins,
  })
}

/** A new planned grant for a stay and access point, or why no PIN could be made. */
export function planGrant(
  input: PlanGrantInput,
): Result<PlannedGrant, PinError> {
  const pin = choosePin(input)
  if (!pin.ok) return pin
  const { replaced, target } = input
  const changed = replaced && wasShown(replaced) && replaced.pin !== pin.value
  const pinChange = changed
    ? {
        replacedGrantId: replaced.id,
        urgent: isProtected(replaced, input.now, input.protectHours),
      }
    : null
  const grant: NewGrant = {
    id: input.id,
    stayId: input.stay.id,
    accessPointId: target.accessPointId,
    apartmentId: target.apartmentId,
    deviceId: target.deviceId,
    replacesGrantId: replaced?.id ?? null,
    providerKeyName: nextKeyName(
      input.prefix,
      input.stay.shortId,
      input.usedKeyNames,
    ),
    pin: pin.value,
    startsAt: target.window.startsAt,
    endsAt: target.window.endsAt,
  }
  return ok({ grant, pinChange })
}

export interface NewDoorCodeInput {
  readonly current: Grant
  readonly stay: Pick<AccessStay, 'id' | 'shortId'>
  /** All grants that share the keypad or the stay (for PINs and key names). */
  readonly grants: readonly Grant[]
  readonly window: CodeWindow
  readonly id: string
  readonly prefix: string
  readonly pinLength: number
  readonly rules: GrantRules
  readonly random: PinRandom
  readonly now: Date
}

export interface NewDoorCode {
  readonly retire: { readonly grantId: string; readonly event: GrantEvent }
  readonly plan: NewGrant
}

export type NewDoorCodeError = TransitionError | PinError

/**
 * "New door code" (decision 98): the old grant is revoked (or cancelled if never sent) even when protected, and a
 * new grant with a different PIN replaces it. The chat rule sends the new code once it is confirmed (chat.ts).
 */
export function planNewDoorCode(
  input: NewDoorCodeInput,
): Result<NewDoorCode, NewDoorCodeError> {
  const { current, now } = input
  const event: GrantEvent = wasSent(current)
    ? { type: 'revoke', at: now, reason: 'new_code' }
    : { type: 'not_needed', at: now, reason: 'new_code' }
  const allowed = applyGrantEvent(current, event, input.rules)
  if (!allowed.ok) return allowed
  const planned = planGrant({
    id: input.id,
    stay: input.stay,
    target: { ...current, window: input.window },
    replaced: null,
    usedKeyNames: input.grants
      .filter((g) => g.stayId === input.stay.id)
      .map((g) => g.providerKeyName),
    takenPins: new Set([
      ...takenPinsOn(current.deviceId, input.grants),
      ...(current.pin ? [current.pin] : []),
    ]),
    prefix: input.prefix,
    pinLength: input.pinLength,
    protectHours: input.rules.protectHours,
    random: input.random,
    now,
  })
  if (!planned.ok) return err(planned.error)
  return ok({
    retire: { grantId: current.id, event },
    plan: { ...planned.value.grant, replacesGrantId: current.id },
  })
}
