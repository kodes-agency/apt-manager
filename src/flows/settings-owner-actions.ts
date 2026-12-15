// The owner's settings actions that need an audit row next to the change:
// - "Show code" for a stored lockbox code: the read and its `lockbox_code_revealed` row in one transaction, so a code
//   is never shown without the row. The row is about the access point and holds nothing else (never the code).
// - The per-apartment ЕСТИ fields (place uin, floor, default night price): checked, stored, and `apartment_changed`
//   with the names of the fields that changed (never the values); no row when nothing changed.
import { revealStaticCode } from '#/modules/access/index.server'
import { recordAudit } from '#/modules/audit/index.server'
import {
  parseApartmentEsti,
  updateApartmentEsti,
  updateApartmentWifi,
} from '#/modules/stays/index.server'
import type { ApartmentEstiIssues } from '#/modules/stays/index.server'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import { isRowId } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

export interface RevealLockboxCodeDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
}

/** The stored static code in clear, audited; null (and no row) for an unknown point or one without a code. */
export async function revealLockboxCode(
  accessPointId: string,
  deps: RevealLockboxCodeDeps,
): Promise<string | null> {
  if (!isRowId(accessPointId)) return null
  const code = await deps.db.transaction(async (tx) => {
    const found = await revealStaticCode(tx, deps.cipher, accessPointId)
    if (found === null) return null
    await recordAudit(tx, {
      actor: 'owner',
      action: 'lockbox_code_revealed',
      subjectType: 'access_point',
      subjectId: accessPointId,
      details: {},
    })
    return found
  })
  logInfo('lockbox_code_revealed', {
    accessPointId,
    result: code === null ? 'none' : 'shown',
  })
  return code
}

export interface UpdateApartmentEstiDeps {
  readonly db: AppDb
}

export type UpdateApartmentEstiError =
  | { readonly kind: 'invalid'; readonly issues: ApartmentEstiIssues }
  | { readonly kind: 'not_found' }

/** Saves the ЕСТИ fields of one apartment. `changed` is how many fields changed (0: nothing written or audited). */
export async function updateApartmentEstiByOwner(
  apartmentId: string,
  value: unknown,
  deps: UpdateApartmentEstiDeps,
): Promise<Result<{ readonly changed: number }, UpdateApartmentEstiError>> {
  const parsed = parseApartmentEsti(value)
  if (!parsed.ok) return err({ kind: 'invalid', issues: parsed.error })
  if (!isRowId(apartmentId)) return err({ kind: 'not_found' })
  const result = await deps.db.transaction(
    async (tx): Promise<number | null> => {
      const updated = await updateApartmentEsti(tx, apartmentId, parsed.value)
      if (updated === null) return null
      if (updated.changed.length > 0) {
        await recordAudit(tx, {
          actor: 'owner',
          action: 'apartment_changed',
          subjectType: 'apartment',
          subjectId: apartmentId,
          details: { apartmentId, fields: [...updated.changed] },
        })
      }
      return updated.changed.length
    },
  )
  if (result === null) return err({ kind: 'not_found' })
  logInfo('apartment_esti_saved', { apartmentId, changed: result })
  return ok({ changed: result })
}

/** One apartment, one audit entry. The network name and password never enter the audit record. */
export async function updateApartmentWifiByOwner(
  apartmentId: string,
  value: unknown,
  deps: { readonly db: AppDb; readonly cipher: FieldCipher },
): Promise<Result<boolean, 'invalid' | 'not_found'>> {
  if (!isRowId(apartmentId)) return err('not_found')
  return deps.db.transaction(async (tx) => {
    const saved = await updateApartmentWifi(tx, deps.cipher, apartmentId, value)
    if (saved.ok && saved.value) {
      await recordAudit(tx, {
        actor: 'owner',
        action: 'apartment_changed',
        subjectType: 'apartment',
        subjectId: apartmentId,
        details: { apartmentId, fields: ['wifi'] },
      })
    }
    return saved
  })
}
