// "Revoke now" (architecture 7.3, product spec 3.1/3.4): the owner ends a HELD code (and, once no held code of the
// stay is left, the held guest link with it), in one transaction with audit rows. The reconciler then deletes the
// code at the keypad and never plans it again. Only held codes: if the reconciler lifted the hold meanwhile (the stay
// wants the code again, so it is the guest's working code now), the stale click is refused as `not_held`.
import {
  hasLiveGrant,
  loadGrantsForStay,
  transitionGrant,
} from '#/modules/access/index.server'
import { isLiveStatus } from '#/modules/access'
import type { AccessSettings, Grant } from '#/modules/access'
import type { ApplyError } from '#/modules/access/index.server'
import { recordAudit } from '#/modules/audit/index.server'
import {
  applyCancelPlan,
  findCurrentLink,
} from '#/modules/guest-links/index.server'
import { planReleaseHeld } from '#/modules/guest-links'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logError, logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { grantRules } from './access-support'

export interface RevokeDoorCodeDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly settings: AccessSettings
}

export interface RevokeDoorCodeInput {
  readonly stayId: string
  readonly grantId: string
}

export type RevokeDoorCodeError = 'not_found' | 'not_held' | 'conflict'

export interface RevokedCode {
  readonly grantId: string
  /** The stay still has a working (live, not held) code on that door: the guest is not locked out. */
  readonly replacementLive: boolean
  /** The held guest link was revoked too (no held code of the stay was left). */
  readonly linkRevoked: boolean
}

class Rollback extends Error {
  constructor(readonly failure: ApplyError) {
    super('revoke now rolled back')
  }
}

async function auditCodeRevoked(db: AppDb, grant: Grant): Promise<void> {
  await recordAudit(db, {
    actor: 'owner',
    action: 'code_revoked',
    subjectType: 'access_grant',
    subjectId: grant.id,
    details: { grantId: grant.id, reason: grant.revokeReason ?? 'owner' },
  })
}

async function auditLinkRevoked(db: AppDb, linkId: string): Promise<void> {
  await recordAudit(db, {
    actor: 'owner',
    action: 'link_revoked',
    subjectType: 'guest_link',
    subjectId: linkId,
    details: { linkId, reason: 'cancelled' },
  })
}

/** The held link goes too, once the stay has no other held code. */
async function revokeHeldLink(
  tx: AppDb,
  stayId: string,
  others: readonly Grant[],
  now: Date,
): Promise<boolean> {
  if (others.some((g) => g.revokeHeld && isLiveStatus(g.status))) return false
  const link = await findCurrentLink(tx, stayId)
  if (link === null) return false
  const plan = planReleaseHeld({ link, now })
  const changed = await applyCancelPlan(tx, plan)
  if (changed && plan.action === 'revoke')
    await auditLinkRevoked(tx, plan.linkId)
  return changed
}

async function revokeInTransaction(
  tx: AppDb,
  input: RevokeDoorCodeInput,
  deps: RevokeDoorCodeDeps,
  now: Date,
): Promise<Result<RevokedCode, RevokeDoorCodeError>> {
  const grants = await loadGrantsForStay(tx, deps.cipher, input.stayId)
  const grant = grants.find((g) => g.id === input.grantId)
  if (grant === undefined) return err('not_found')
  if (!grant.revokeHeld || !isLiveStatus(grant.status)) return err('not_held')
  const moved = await transitionGrant(
    tx,
    grant,
    { type: 'revoke_now', at: now },
    grantRules(deps.settings),
  )
  if (!moved.ok) throw new Rollback(moved.error)
  await auditCodeRevoked(tx, grant)
  const others = grants.filter((g) => g.id !== grant.id)
  const linkRevoked = await revokeHeldLink(tx, input.stayId, others, now)
  const replacementLive = await hasLiveGrant(
    tx,
    input.stayId,
    grant.accessPointId,
  )
  return ok({ grantId: grant.id, replacementLive, linkRevoked })
}

export async function revokeDoorCode(
  input: RevokeDoorCodeInput,
  deps: RevokeDoorCodeDeps,
): Promise<Result<RevokedCode, RevokeDoorCodeError>> {
  const now = deps.now()
  try {
    const result = await deps.db.transaction((tx) =>
      revokeInTransaction(tx, input, deps, now),
    )
    if (result.ok)
      logInfo('door_code_revoked', {
        grantId: result.value.grantId,
        linkRevoked: result.value.linkRevoked,
      })
    return result
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
    logError('door_code_revoke_conflict', null, {
      grantId: input.grantId,
      kind: error.failure.kind,
    })
    return err('conflict')
  }
}
