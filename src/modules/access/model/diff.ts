// Reconciler step 2 (architecture 7.3): wanted grants against `access_grant` rows. Plans new grants, cancels
// never-sent ones, revokes unwanted ones or holds them when protected, and reports alert signals. No keypad data
// here; reconcile.ts compares grants with the key list. Actions are data: the reconcile flow applies them.
import { desiredGrants } from './desired'
import type { DesiredGrant } from './desired'
import { heldSignal, keyOf, reviewGrant } from './diff-review'
import type {
  Context,
  DiffAction,
  DiffInput,
  DiffResult,
  GrantReview,
} from './diff-review'
import { planGrant, takenPinsOn } from './plan-grant'
import type { NewGrant } from './plan-grant'
import type { AccessSignal } from './signals'
import { unconfirmedAlertAt, windowMatches } from './timing'
import { isLiveStatus } from './types'
import type { Grant } from './types'

export type { DiffAction, DiffInput, DiffResult } from './diff-review'

/** The grant a new one replaces: one retired this run for the stay (same point first), else one held for it. */
function replacedFor(
  d: DesiredGrant,
  retired: readonly Grant[],
  grants: readonly Grant[],
): Grant | null {
  const ofStay = retired.filter((g) => g.stayId === d.stayId)
  const fromRun =
    ofStay.find((g) => g.accessPointId === d.accessPointId) ?? ofStay.at(0)
  if (fromRun) return fromRun
  const held = grants.filter(
    (g) => g.stayId === d.stayId && g.revokeHeld && isLiveStatus(g.status),
  )
  return (
    held.sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0] ??
    null
  )
}

interface PlanState {
  readonly actions: readonly DiffAction[]
  readonly signals: readonly AccessSignal[]
  readonly planned: readonly NewGrant[]
}

function planOne(
  state: PlanState,
  d: DesiredGrant,
  retired: readonly Grant[],
  ctx: Context,
): PlanState {
  const { input } = ctx
  const stay = ctx.assessments.get(d.stayId)?.stay
  if (!stay) return state
  const replaced = replacedFor(d, retired, input.grants)
  const onDevice = state.planned
    .filter((p) => p.deviceId === d.deviceId)
    .map((p) => p.pin)
  const takenPins = new Set([
    ...takenPinsOn(d.deviceId, input.grants),
    ...(input.extraTakenPins?.get(d.deviceId) ?? []),
    ...onDevice,
  ])
  const usedKeyNames = [...input.grants, ...state.planned]
    .filter((g) => g.stayId === d.stayId)
    .map((g) => g.providerKeyName)
  const result = planGrant({
    id: input.newId(),
    stay,
    target: d,
    replaced,
    usedKeyNames,
    takenPins,
    prefix: input.prefix,
    pinLength: input.settings.pinLength,
    protectHours: input.settings.protectHours,
    random: input.random,
    now: input.now,
  })
  if (!result.ok) {
    const signal: AccessSignal = {
      kind: 'pin_unavailable',
      stayId: d.stayId,
      accessPointId: d.accessPointId,
    }
    return { ...state, signals: [...state.signals, signal] }
  }
  const action: DiffAction = { kind: 'plan', ...result.value }
  return {
    ...state,
    actions: [...state.actions, action],
    planned: [...state.planned, result.value.grant],
  }
}

function unconfirmedSignals(
  ctx: Context,
  confirmed: ReadonlySet<string>,
  blocked: ReadonlySet<string>,
): readonly AccessSignal[] {
  const { input } = ctx
  return [...ctx.desired.entries()].flatMap(([key, d]): AccessSignal[] => {
    if (!d.due || confirmed.has(key) || blocked.has(key)) return []
    const created = input.grants
      .filter(
        (g) =>
          keyOf(g.stayId, g.accessPointId) === key &&
          isLiveStatus(g.status) &&
          !g.revokeHeld &&
          windowMatches(g, d.window, input.now),
      )
      .map((g) => g.createdAt.getTime())
    const firstCreatedAt = new Date(
      created.length > 0 ? Math.min(...created) : input.now.getTime(),
    )
    const alertAt = unconfirmedAlertAt(d.window, firstCreatedAt, input.settings)
    if (input.now.getTime() < alertAt.getTime()) return []
    return [
      {
        kind: 'code_unconfirmed',
        stayId: d.stayId,
        accessPointId: d.accessPointId,
      },
    ]
  })
}

interface Release {
  readonly actions: readonly DiffAction[]
  readonly signals: readonly AccessSignal[]
  readonly satisfied: ReadonlySet<string>
  readonly confirms: ReadonlySet<string>
}

/**
 * Held grants the stay wants again. At most one per (stay, point) is released (the newest), and none while a live,
 * not held grant keeps the slot: the partial unique index allows one, and a second would fail the whole run. The
 * rest stay held and keep signalling. Unholds go after the other transitions, which free slots first.
 */
function releaseHolds(
  candidates: readonly Grant[],
  taken: ReadonlySet<string>,
  ctx: Context,
): Release {
  const newestFirst = [...candidates].sort(
    (x, y) => y.createdAt.getTime() - x.createdAt.getTime(),
  )
  const released = newestFirst.filter((g, i) => {
    const key = keyOf(g.stayId, g.accessPointId)
    const earlier = newestFirst.slice(0, i)
    return (
      !taken.has(key) &&
      !earlier.some((o) => keyOf(o.stayId, o.accessPointId) === key)
    )
  })
  const kept = newestFirst.filter((g) => !released.includes(g))
  const keys = (gs: readonly Grant[]) =>
    new Set(gs.map((g) => keyOf(g.stayId, g.accessPointId)))
  return {
    actions: released.map((g): DiffAction => ({
      kind: 'transition',
      grantId: g.id,
      event: { type: 'unhold', at: ctx.input.now },
    })),
    signals: kept.map((g) => heldSignal(g, ctx)),
    satisfied: keys(released),
    confirms: keys(released.filter((g) => g.status === 'confirmed')),
  }
}

export function diffGrants(input: DiffInput): DiffResult {
  const wanted = desiredGrants(input)
  const ctx: Context = {
    input,
    desired: new Map(
      wanted.desired.map((d) => [keyOf(d.stayId, d.accessPointId), d]),
    ),
    assessments: wanted.assessments,
    points: new Map(input.accessPoints.map((p) => [p.id, p])),
  }
  const reviews = input.grants.map((g) => reviewGrant(g, ctx))
  const pick = (f: (r: GrantReview) => string | undefined) =>
    new Set(reviews.flatMap((r) => f(r) ?? []))
  const release = releaseHolds(
    reviews.flatMap((r) => (r.releasable ? [r.releasable] : [])),
    pick((r) => r.satisfies),
    ctx,
  )
  const satisfied = new Set([...pick((r) => r.satisfies), ...release.satisfied])
  const blocked = pick((r) => r.blocks)
  const retired = reviews.flatMap((r) => (r.retired ? [r.retired] : []))
  const toPlan = wanted.desired.filter(
    (d) =>
      d.due &&
      !satisfied.has(keyOf(d.stayId, d.accessPointId)) &&
      !blocked.has(keyOf(d.stayId, d.accessPointId)),
  )
  const plans = toPlan.reduce<PlanState>(
    (state, d) => planOne(state, d, retired, ctx),
    { actions: [], signals: [], planned: [] },
  )
  return {
    actions: [
      ...reviews.flatMap((r) => r.actions),
      ...release.actions,
      ...plans.actions,
    ],
    signals: [
      ...wanted.signals,
      ...reviews.flatMap((r) => r.signals),
      ...release.signals,
      ...plans.signals,
      ...unconfirmedSignals(
        ctx,
        new Set([...pick((r) => r.confirms), ...release.confirms]),
        blocked,
      ),
    ],
  }
}
