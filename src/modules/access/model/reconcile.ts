// Reconciler step 4 (architecture 7.3): each grant against its keypad's key list, matched by the grant's own key
// name only, so the owner's codes and other environments' codes are never touched (decision 40). Actions are data;
// the flow applies `create_sent` BEFORE a createCode (a create that times out may land), `delete_sent` after a
// successful deleteCode. A second keypad code with a grant's name (a create that landed twice) is deleted, with the
// same back-off and cap as a revoking code (C3): the flow keeps those deletes per grant, and after the last one a
// copy still listed is a `revoke_unverified` fact (the owner deletes it in the SwitchBot app).
import type { DeviceId, ProviderCode, ProviderCodeRequest } from '../provider'
import { MAX_CREATE_ATTEMPTS } from './grant-state'
import type { GrantEvent, GrantRules } from './grant-state'
import type { AccessSignal } from './signals'
import { clampStart } from './timing'
import { ACCESS_GRANT_LIVE_STATUSES } from '../schema'
import { isLiveStatus } from './types'
import type { Grant, GrantStatus } from './types'

/** Assumption (architecture 7.3): a code not listed this long after createKey is sent again. */
export const RESEND_AFTER_MINUTES = 10

/** Assumption (architecture 7.3): wait before delete n+1 is "next run, then 1 h, then 6 h"; the last repeats. */
export const DELETE_BACKOFF_MINUTES: readonly number[] = [0, 60, 360]

/**
 * Assumption (P0.1 step 6 measures whether a delete lands within 15 minutes): after the last allowed delete, the
 * code must still be listed this long later before the grant becomes revoke_unverified.
 */
export const VERIFY_AFTER_DELETE_MINUTES = 15

const MS_PER_MINUTE = 60_000

export type ReconcileAction =
  | {
      readonly kind: 'create_code'
      readonly grantId: string
      readonly deviceId: DeviceId
      readonly code: ProviderCodeRequest
    }
  | {
      readonly kind: 'delete_code'
      readonly grantId: string
      readonly deviceId: DeviceId
      readonly providerCodeId: string
    }
  | {
      /** A second code with this grant's name: deleted at the keypad, the grant itself is not changed. */
      readonly kind: 'delete_duplicate'
      readonly grantId: string
      readonly deviceId: DeviceId
      readonly providerCodeId: string
    }
  | {
      readonly kind: 'transition'
      readonly grantId: string
      readonly event: GrantEvent
    }

/** The deletes sent so far for a grant's same-name copies, and when the last one was sent. */
export interface CopyDeletes {
  readonly attempts: number
  readonly lastAt: Date
}

export interface ReconcileInput {
  readonly grants: readonly Grant[]
  /** The key list of every keypad (AccessProvider.listCodes). */
  readonly codes: ReadonlyMap<DeviceId, readonly ProviderCode[]>
  readonly rules: GrantRules
  readonly now: Date
  /** Per grant id: the copy deletes sent before (none: no copy was deleted yet). */
  readonly copyDeletes?: ReadonlyMap<string, CopyDeletes>
}

export interface ReconcileResult {
  readonly actions: readonly ReconcileAction[]
  readonly signals: readonly AccessSignal[]
  /** Grants with a same-name copy listed now: the flow keeps their copy deletes, and may drop the others'. */
  readonly grantsWithCopies: readonly string[]
}

interface Step {
  readonly actions: readonly ReconcileAction[]
  readonly signals: readonly AccessSignal[]
}

const NOTHING: Step = { actions: [], signals: [] }
const KEY_LIST_STATUSES: readonly GrantStatus[] = [
  ...ACCESS_GRANT_LIVE_STATUSES,
  'revoking',
  'revoke_unverified',
]

/** Step 3: SwitchBot is called only when some grant needs its key list. */
export function needsKeyList(grants: readonly Grant[]): boolean {
  return grants.some((g) => KEY_LIST_STATUSES.includes(g.status))
}

const step = (g: Grant, event: GrantEvent): Step => ({
  actions: [{ kind: 'transition', grantId: g.id, event }],
  signals: [],
})

const minutesSince = (from: Date | null, now: Date): number =>
  from === null
    ? Number.POSITIVE_INFINITY
    : (now.getTime() - from.getTime()) / MS_PER_MINUTE

const hasEnded = (g: Grant, now: Date): boolean =>
  now.getTime() >= g.endsAt.getTime()

/** A listed PIN that decrypted and differs means this is not our code as created. */
const pinDiffers = (g: Grant, code: ProviderCode): boolean =>
  code.pin !== null && g.pin !== null && code.pin !== g.pin

function create(g: Grant, now: Date): Step {
  const startsAt = clampStart(g.startsAt, now)
  // In the last minute before the end the start rounds up to the end (or past it): no window is left, so the grant
  // is as good as ended. Nothing is sent and its stored window never becomes empty; the next run, past the end,
  // marks it expired (`ended` refuses an earlier time).
  if (startsAt.getTime() >= g.endsAt.getTime()) return NOTHING
  if (g.pin === null) return NOTHING // the PIN could not be decrypted; the flow logs it, the unconfirmed alert follows
  const code = {
    name: g.providerKeyName,
    pin: g.pin,
    startsAt,
    endsAt: g.endsAt,
  }
  return {
    actions: [
      { kind: 'create_code', grantId: g.id, deviceId: g.deviceId, code },
    ],
    signals: [],
  }
}

function seenOrMismatch(g: Grant, code: ProviderCode, now: Date): Step {
  if (pinDiffers(g, code)) {
    return {
      actions: [],
      signals: [
        {
          kind: 'code_unconfirmed',
          stayId: g.stayId,
          accessPointId: g.accessPointId,
        },
      ],
    }
  }
  return step(g, { type: 'seen', at: now, providerKeyId: code.id })
}

function toCreate(g: Grant, code: ProviderCode | undefined, now: Date): Step {
  if (code) return seenOrMismatch(g, code, now)
  if (hasEnded(g, now)) return step(g, { type: 'ended', at: now })
  if (g.status === 'planned') return create(g, now)
  if (minutesSince(g.lastAttemptAt, now) < RESEND_AFTER_MINUTES) return NOTHING
  if (g.attempts >= MAX_CREATE_ATTEMPTS)
    return step(g, { type: 'gave_up', at: now })
  return create(g, now)
}

function confirmed(g: Grant, code: ProviderCode | undefined, now: Date): Step {
  if (hasEnded(g, now)) return step(g, { type: 'ended', at: now })
  return code ? NOTHING : step(g, { type: 'missing', at: now })
}

/** Gone, or past its end: a time-limited code no longer opens the door, so it counts as revoked. */
function isGone(g: Grant, code: ProviderCode | undefined, now: Date): boolean {
  return code === undefined || hasEnded(g, now)
}

/** Whether a delete may be sent now: the next run, then 1 h, then 6 h after the one before. */
function deleteDue(sent: number, waited: number): boolean {
  const backoff =
    DELETE_BACKOFF_MINUTES[Math.min(sent, DELETE_BACKOFF_MINUTES.length - 1)] ??
    0
  return sent === 0 || waited >= backoff
}

function revoking(
  g: Grant,
  code: ProviderCode | undefined,
  rules: GrantRules,
  now: Date,
): Step {
  const waited = minutesSince(g.lastAttemptAt, now)
  // No delete sent yet, so lastAttemptAt is the last createKey: one that recent may still land on the keypad.
  const createInFlight = g.deleteAttempts === 0 && waited < RESEND_AFTER_MINUTES
  if (!code && createInFlight && !hasEnded(g, now)) return NOTHING
  if (!code || isGone(g, code, now)) return step(g, { type: 'gone', at: now })
  if (g.deleteAttempts >= rules.deleteAttempts) {
    return waited >= VERIFY_AFTER_DELETE_MINUTES
      ? step(g, { type: 'delete_unverified', at: now })
      : NOTHING
  }
  if (!deleteDue(g.deleteAttempts, waited)) return NOTHING
  return {
    actions: [
      {
        kind: 'delete_code',
        grantId: g.id,
        deviceId: g.deviceId,
        providerCodeId: code.id,
      },
    ],
    signals: [],
  }
}

/** A failed grant's code that shows up late is adopted, unless the stay already has another live grant there. */
function failedLate(
  g: Grant,
  code: ProviderCode | undefined,
  grants: readonly Grant[],
  now: Date,
): Step {
  if (!code || hasEnded(g, now)) return NOTHING
  const sibling = grants.some(
    (o) =>
      o.id !== g.id &&
      o.stayId === g.stayId &&
      o.accessPointId === g.accessPointId &&
      isLiveStatus(o.status),
  )
  return sibling ? NOTHING : seenOrMismatch(g, code, now)
}

/** Grants whose code is kept or deleted by name: a second listed code with the same name is a copy to delete. */
const DUPLICATE_STATUSES: readonly GrantStatus[] = [
  ...ACCESS_GRANT_LIVE_STATUSES,
  'revoking',
]

/** The grant's own code (its stored key id first, else the first listed) and any copies with the same name. */
function codesOf(
  g: Grant,
  list: readonly ProviderCode[],
): {
  readonly code: ProviderCode | undefined
  readonly copies: readonly ProviderCode[]
} {
  const named = list.filter((c) => c.name === g.providerKeyName)
  const code = named.find((c) => c.id === g.providerKeyId) ?? named.at(0)
  const copies = DUPLICATE_STATUSES.includes(g.status)
    ? named.filter((c) => c !== code)
    : []
  return { code, copies }
}

/**
 * The copies' deletes, with the revoke back-off and cap: after the last allowed one, a copy still listed once the
 * verify wait is over is a `revoke_unverified` fact (no stays here, so it is not marked as overlapping another).
 */
function copySteps(
  g: Grant,
  copies: readonly ProviderCode[],
  input: ReconcileInput,
): Step {
  if (copies.length === 0) return NOTHING
  const sent = input.copyDeletes?.get(g.id)
  const attempts = sent?.attempts ?? 0
  const waited = minutesSince(sent?.lastAt ?? null, input.now)
  if (attempts >= input.rules.deleteAttempts) {
    if (waited < VERIFY_AFTER_DELETE_MINUTES) return NOTHING
    return {
      actions: [],
      signals: [
        {
          kind: 'revoke_unverified',
          grantId: g.id,
          stayId: g.stayId,
          overlapsAnotherStay: false,
        },
      ],
    }
  }
  if (!deleteDue(attempts, waited)) return NOTHING
  return {
    actions: copies.map((c): ReconcileAction => ({
      kind: 'delete_duplicate',
      grantId: g.id,
      deviceId: g.deviceId,
      providerCodeId: c.id,
    })),
    signals: [],
  }
}

interface GrantStep extends Step {
  /** The grant's id when it has a same-name copy listed, else null. */
  readonly withCopies: string | null
}

function reconcileGrant(
  g: Grant,
  list: readonly ProviderCode[],
  input: ReconcileInput,
): GrantStep {
  const { code, copies } = codesOf(g, list)
  const own = stepFor(g, code, input)
  const copied = copySteps(g, copies, input)
  return {
    actions: [...own.actions, ...copied.actions],
    signals: [...own.signals, ...copied.signals],
    withCopies: copies.length > 0 ? g.id : null,
  }
}

function stepFor(
  g: Grant,
  code: ProviderCode | undefined,
  input: ReconcileInput,
): Step {
  const { now } = input
  switch (g.status) {
    case 'planned':
    case 'creating':
      return toCreate(g, code, now)
    case 'confirmed':
      return confirmed(g, code, now)
    case 'revoking':
      return revoking(g, code, input.rules, now)
    case 'revoke_unverified':
      return isGone(g, code, now) ? step(g, { type: 'gone', at: now }) : NOTHING
    case 'failed':
      return failedLate(g, code, input.grants, now)
    default:
      return NOTHING
  }
}

/** Actions and signals for every grant, given one key list per keypad. */
export function reconcileWithKeypads(input: ReconcileInput): ReconcileResult {
  const steps = input.grants.map((g): GrantStep => {
    const list = input.codes.get(g.deviceId)
    return list
      ? reconcileGrant(g, list, input)
      : { ...NOTHING, withCopies: null }
  })
  const missingDevices = [
    ...new Set(
      input.grants
        .filter(
          (g) =>
            KEY_LIST_STATUSES.includes(g.status) &&
            !input.codes.has(g.deviceId),
        )
        .map((g) => g.deviceId),
    ),
  ]
  return {
    actions: steps.flatMap((s) => s.actions),
    signals: [
      ...steps.flatMap((s) => s.signals),
      ...missingDevices.map((deviceId): AccessSignal => ({
        kind: 'device_missing',
        deviceId,
      })),
    ],
    grantsWithCopies: steps.flatMap((s) =>
      s.withCopies === null ? [] : [s.withCopies],
    ),
  }
}
