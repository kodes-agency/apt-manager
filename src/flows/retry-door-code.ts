// The owner's retry of a failed code (data-model "Access grant": failed --owner retry--> planned). Refused while the
// stay already has a live (not held) grant on that door: the one-live-grant index allows one, and that grant is the
// guest's code. The reconciler sends the retried grant on its next run. Audited as `code_retried` (subject the stay)
// in the same transaction.
import {
  hasLiveGrant,
  loadGrantsForStay,
  transitionGrant,
} from '#/modules/access/index.server'
import type { AccessSettings } from '#/modules/access'
import { recordAudit } from '#/modules/audit/index.server'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { grantRules } from './access-support'

export interface RetryDoorCodeDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly settings: AccessSettings
}

export type RetryDoorCodeError =
  'not_found' | 'not_failed' | 'live_grant_exists' | 'conflict'

export async function retryDoorCode(
  input: { readonly stayId: string; readonly grantId: string },
  deps: RetryDoorCodeDeps,
): Promise<Result<{ readonly grantId: string }, RetryDoorCodeError>> {
  const result = await deps.db.transaction(
    async (
      tx,
    ): Promise<Result<{ readonly grantId: string }, RetryDoorCodeError>> => {
      const grants = await loadGrantsForStay(tx, deps.cipher, input.stayId)
      const grant = grants.find((g) => g.id === input.grantId)
      if (grant === undefined) return err('not_found')
      if (grant.status !== 'failed') return err('not_failed')
      if (await hasLiveGrant(tx, input.stayId, grant.accessPointId))
        return err('live_grant_exists')
      const moved = await transitionGrant(
        tx,
        grant,
        { type: 'retry', at: deps.now() },
        grantRules(deps.settings),
      )
      if (moved.ok) {
        await recordAudit(tx, {
          actor: 'owner',
          action: 'code_retried',
          subjectType: 'stay',
          subjectId: input.stayId,
          details: { grantId: grant.id },
        })
        return ok({ grantId: grant.id })
      }
      return err(
        moved.error.kind === 'live_grant_exists'
          ? 'live_grant_exists'
          : 'conflict',
      )
    },
  )
  if (result.ok) logInfo('door_code_retried', { grantId: input.grantId })
  return result
}
