// The access points on the settings page: the list for the form (the lockbox code is never in it, only whether one
// is set), create, edit and the owner's reveal of a stored code. The checks and the encrypted storage are in the
// access module.
import type { AppServices } from '#/flows/services'
import { revealLockboxCode } from '#/flows/settings-owner-actions'
import {
  createAccessPoint,
  listAccessPointRecords,
  updateAccessPoint,
} from '#/modules/access'
import type {
  AccessPointAdminRecord,
  SaveAccessPointError,
} from '#/modules/access'
import { listApartments } from '#/modules/stays'

export interface ApartmentOption {
  readonly id: string
  readonly code: string
}

export interface AccessPointsView {
  readonly points: readonly AccessPointAdminRecord[]
  readonly apartments: readonly ApartmentOption[]
}

export async function loadAccessPointsView(
  services: AppServices,
): Promise<AccessPointsView> {
  const [points, apartments] = await Promise.all([
    listAccessPointRecords(services.db),
    listApartments(services.db),
  ])
  return {
    points,
    apartments: apartments.map(({ id, code }) => ({ id, code })),
  }
}

export type SavePointOutcome =
  | { readonly ok: true; readonly id: string; readonly changed: boolean }
  | {
      readonly ok: false
      readonly kind: SaveAccessPointError['kind']
      /** Field name to message; empty unless the values were invalid. */
      readonly issues: Readonly<Record<string, string>>
    }

function failure(error: SaveAccessPointError): SavePointOutcome {
  return {
    ok: false,
    kind: error.kind,
    issues:
      error.kind === 'invalid'
        ? Object.fromEntries(error.issues.map((i) => [i.field, i.message]))
        : {},
  }
}

/** `id` set: edit that point; unset: create. `value` is the form's values, checked by the access module. */
export async function saveAccessPoint(
  services: AppServices,
  id: string | null,
  value: unknown,
): Promise<SavePointOutcome> {
  if (id === null) {
    const made = await createAccessPoint(services.db, services.cipher, value)
    return made.ok
      ? { ok: true, id: made.value.id, changed: true }
      : failure(made.error)
  }
  const saved = await updateAccessPoint(services.db, services.cipher, id, value)
  return saved.ok
    ? { ok: true, id, changed: saved.value.changed }
    : failure(saved.error)
}

export async function revealCode(
  services: AppServices,
  id: string,
): Promise<{ readonly code: string | null }> {
  return { code: await revealLockboxCode(id, services) }
}
