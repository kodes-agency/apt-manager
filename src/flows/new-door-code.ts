// "New door code" (decision 98): for every live code of the stay, the old grant is revoked (even when protected; or
// cancelled if never sent) and a new grant with a fresh PIN replaces it, in one transaction with one audit row per
// door. It is also the owner's way back after "Revoke now" (decision 118 blocks automatic replanning): each door of a
// booked stay whose code the owner revoked, and that has no live code, gets a fresh grant (replacing nothing, so the
// chat sends it as a first code), whether or not the stay's other doors have live codes (C4). The reconciler sends the new code to the keypad, and send-code-message sends it in the
// chat once it is confirmed (chatDecision sends after a `new_code` replacement). Nothing here calls SwitchBot.
import {
  codePointsFor,
  codeWindow,
  isLiveStatus,
  planNewDoorCode,
  planGrant,
  takenPinsOn,
} from '#/modules/access'
import {
  applyDiffActions,
  cryptoPinRandom,
  listAccessPoints,
  loadGrantsForNewCode,
} from '#/modules/access/index.server'
import type {
  AccessPoint,
  AccessSettings,
  AccessStay,
  CodeWindow,
  DiffAction,
  Grant,
  NewGrant,
  PinRandom,
} from '#/modules/access'
import type { ApplyFailure } from '#/modules/access/index.server'
import { recordAudit } from '#/modules/audit/index.server'
import type { StayTimeSettings } from '#/modules/stays'
import { getApartmentCode } from '#/modules/stays/index.server'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logError, logInfo } from '#/platform/log'
import { newId } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { grantRules, loadAccessStay } from './access-support'

export interface NewDoorCodeDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly settings: AccessSettings
  readonly stayTimes: StayTimeSettings
  /** `ACCESS_CODE_PREFIX` of this environment. */
  readonly prefix: string
  readonly random?: PinRandom
  readonly newId?: () => string
}

export type NewDoorCodeFlowError =
  | 'stay_not_found'
  /**
   * No planned, creating or confirmed (not held) grant, and no owner-revoked door of a booked stay: nothing to renew;
   * the reconciler makes the first one.
   */
  | 'no_live_grant'
  | 'times_not_set'
  | 'window_invalid'
  | 'pin_unavailable'
  /** The state machine refused to retire the current grant. */
  | 'refused'
  /** Another action changed the grants meanwhile (the reconciler, or a second click): reload and try again. */
  | 'conflict'

export interface RenewedCode {
  readonly accessPointId: string
  readonly oldGrantId: string
  readonly newGrantId: string
}

interface Plan {
  readonly actions: readonly DiffAction[]
  readonly renewed: readonly (RenewedCode & { readonly apartmentId: string })[]
}

class Rollback extends Error {
  constructor(readonly failure: ApplyFailure) {
    super('new door code rolled back')
  }
}

/** A planned grant as the model sees it, so the next door's plan counts its key name and PIN as taken. */
function asPlanned(g: NewGrant, now: Date): Grant {
  return {
    ...g,
    status: 'planned',
    revokeHeld: false,
    attempts: 0,
    deleteAttempts: 0,
    lastAttemptAt: null,
    lastError: null,
    confirmedAt: null,
    providerKeyId: null,
    firstShownAt: null,
    revokeReason: null,
    revokedAt: null,
    chatSentAt: null,
    createdAt: now,
  }
}

interface PlanContext {
  readonly stay: AccessStay
  readonly window: CodeWindow
  readonly grants: readonly Grant[]
  readonly points: readonly AccessPoint[]
  readonly deps: NewDoorCodeDeps
  readonly now: Date
}

const NO_PLAN: Plan = { actions: [], renewed: [] }

/** Renew every live code of the stay, then give each owner-revoked door a fresh first code (C4). */
function planAll(ctx: PlanContext): Result<Plan, NewDoorCodeFlowError> {
  const replaced = planReplacements(ctx)
  if (!replaced.ok) return replaced
  const plan = planOwnerRevoked(ctx, replaced.value)
  if (!plan.ok) return plan
  return plan.value.renewed.length === 0 ? err('no_live_grant') : plan
}

/** The grants the plan so far knows of: the loaded ones plus those it plans, so key names and PINs stay unique. */
function knownGrants(ctx: PlanContext, plan: Plan): readonly Grant[] {
  const planned = plan.actions.flatMap((a) =>
    a.kind === 'plan' ? [asPlanned(a.grant, ctx.now)] : [],
  )
  return [...ctx.grants, ...planned]
}

/** A new grant with a fresh PIN for each live (not held) code of the stay; the old one is retired. */
function planReplacements(
  ctx: PlanContext,
): Result<Plan, NewDoorCodeFlowError> {
  const { stay, grants, deps, now } = ctx
  const currents = grants.filter(
    (g) => g.stayId === stay.id && isLiveStatus(g.status) && !g.revokeHeld,
  )
  let plan = NO_PLAN
  for (const current of currents) {
    const made = planNewDoorCode({
      current,
      stay,
      grants: knownGrants(ctx, plan),
      window: ctx.window,
      id: (deps.newId ?? newId)(),
      prefix: deps.prefix,
      pinLength: deps.settings.pinLength,
      rules: grantRules(deps.settings),
      random: deps.random ?? cryptoPinRandom,
      now,
    })
    if (!made.ok)
      return err(typeof made.error === 'string' ? 'pin_unavailable' : 'refused')
    const { retire, plan: grant } = made.value
    plan = {
      actions: [
        ...plan.actions,
        { kind: 'transition', grantId: retire.grantId, event: retire.event },
        { kind: 'plan', grant, pinChange: null },
      ],
      renewed: [
        ...plan.renewed,
        {
          accessPointId: current.accessPointId,
          oldGrantId: current.id,
          newGrantId: grant.id,
          apartmentId: current.apartmentId,
        },
      ],
    }
  }
  return ok(plan)
}

const isOwnerRevoked = (g: Grant): boolean =>
  g.revokeReason === 'owner' && ['revoking', 'revoked'].includes(g.status)

/**
 * The stay's code doors whose code the owner revoked ("Revoke now") and that have no live grant now, each with its
 * newest owner-revoked grant. Only for a booked stay: a cancelled or no-show stay gets no new code.
 */
function ownerRevokedDoors(
  ctx: PlanContext,
): readonly { readonly point: AccessPoint; readonly revoked: Grant }[] {
  const { stay, grants } = ctx
  const booked = stay.status === 'confirmed' && stay.noShowAt === null
  if (!booked || stay.apartmentId === null) return []
  const ofStay = grants.filter((g) => g.stayId === stay.id)
  return codePointsFor(stay.apartmentId, ctx.points).flatMap((point) => {
    const onDoor = ofStay.filter((g) => g.accessPointId === point.id)
    if (onDoor.some((g) => isLiveStatus(g.status))) return []
    const revoked = onDoor
      .filter(isOwnerRevoked)
      .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
      .at(0)
    return revoked ? [{ point, revoked }] : []
  })
}

/** Adds a fresh grant for each owner-revoked door to `plan`, with a PIN unlike the revoked one. */
function planOwnerRevoked(
  ctx: PlanContext,
  plan: Plan,
): Result<Plan, NewDoorCodeFlowError> {
  const { stay, deps, now } = ctx
  const apartmentId = stay.apartmentId
  if (apartmentId === null) return ok(plan)
  let next = plan
  for (const { point, revoked } of ownerRevokedDoors(ctx)) {
    if (point.providerDeviceId === null) continue
    const deviceId = point.providerDeviceId
    const known = knownGrants(ctx, next)
    const made = planGrant({
      id: (deps.newId ?? newId)(),
      stay,
      target: {
        accessPointId: point.id,
        apartmentId,
        deviceId,
        window: ctx.window,
      },
      replaced: null,
      usedKeyNames: known
        .filter((g) => g.stayId === stay.id)
        .map((g) => g.providerKeyName),
      takenPins: new Set([
        ...takenPinsOn(deviceId, known),
        ...(revoked.pin ? [revoked.pin] : []),
      ]),
      prefix: deps.prefix,
      pinLength: deps.settings.pinLength,
      protectHours: deps.settings.protectHours,
      random: deps.random ?? cryptoPinRandom,
      now,
    })
    if (!made.ok) return err('pin_unavailable')
    const { grant } = made.value
    next = {
      actions: [...next.actions, { kind: 'plan', grant, pinChange: null }],
      renewed: [
        ...next.renewed,
        {
          accessPointId: point.id,
          oldGrantId: revoked.id,
          newGrantId: grant.id,
          apartmentId,
        },
      ],
    }
  }
  return ok(next)
}

async function auditRenewal(
  db: AppDb,
  stayId: string,
  renewed: Plan['renewed'][number],
): Promise<void> {
  const apartmentCode = await getApartmentCode(db, renewed.apartmentId)
  if (apartmentCode === null) throw new Error('Grant apartment not found')
  await recordAudit(db, {
    actor: 'owner',
    action: 'door_code_renewed',
    subjectType: 'stay',
    subjectId: stayId,
    details: {
      apartmentCode,
      newGrantId: renewed.newGrantId,
      oldGrantId: renewed.oldGrantId,
    },
  })
}

async function renewInTransaction(
  tx: AppDb,
  stayId: string,
  deps: NewDoorCodeDeps,
  now: Date,
): Promise<Result<readonly RenewedCode[], NewDoorCodeFlowError>> {
  const loaded = await loadAccessStay(tx, deps.cipher, stayId, deps.stayTimes)
  if (loaded === null) return err('stay_not_found')
  const window = codeWindow(loaded.stay)
  if (!window.ok)
    return err(
      window.error === 'times_not_set' ? 'times_not_set' : 'window_invalid',
    )
  const grants = await loadGrantsForNewCode(tx, deps.cipher, stayId)
  const points = await listAccessPoints(tx)
  const plan = planAll({
    stay: loaded.stay,
    window: window.value,
    grants,
    points,
    deps,
    now,
  })
  if (!plan.ok) return plan
  const applied = await applyDiffActions(tx, deps.cipher, plan.value.actions, {
    grants,
    rules: grantRules(deps.settings),
  })
  if (!applied.ok) throw new Rollback(applied.error)
  for (const renewed of plan.value.renewed)
    await auditRenewal(tx, stayId, renewed)
  return ok(
    plan.value.renewed.map(({ accessPointId, oldGrantId, newGrantId }) => ({
      accessPointId,
      oldGrantId,
      newGrantId,
    })),
  )
}

export async function newDoorCode(
  input: { readonly stayId: string },
  deps: NewDoorCodeDeps,
): Promise<Result<readonly RenewedCode[], NewDoorCodeFlowError>> {
  const now = deps.now()
  try {
    const result = await deps.db.transaction((tx) =>
      renewInTransaction(tx, input.stayId, deps, now),
    )
    if (result.ok)
      logInfo('door_code_renewed', {
        stayId: input.stayId,
        doors: result.value.length,
      })
    return result
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
    const { kind, grantId } = error.failure
    logError('door_code_renew_conflict', null, {
      stayId: input.stayId,
      kind,
      grantId,
    })
    return err(kind === 'refused' ? 'refused' : 'conflict')
  }
}
