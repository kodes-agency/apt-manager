// The per-apartment ЕСТИ fields on the settings page (final review lead item b): the place uin, the floor and the
// default night price of each apartment, and the owner's save. Nothing here is secret; the checks and the audit row
// (`apartment_changed`, field names only) are in the flow.
import { updateApartmentEstiByOwner } from '#/flows/settings-owner-actions'
import type { AppServices } from '#/flows/services'
import { listApartments } from '#/modules/stays/index.server'

export interface ApartmentEstiView {
  readonly id: string
  readonly code: string
  readonly estiPlaceUin: string | null
  readonly floor: number | null
  /** Euro with two decimals ("120.00"), or null. */
  readonly estiAvgNightPrice: string | null
}

export async function loadApartmentEstiView(
  services: AppServices,
): Promise<readonly ApartmentEstiView[]> {
  const apartments = await listApartments(services.db)
  return apartments.map((a) => ({
    id: a.id,
    code: a.code,
    estiPlaceUin: a.estiPlaceUin,
    floor: a.floor,
    estiAvgNightPrice: a.estiAvgNightPrice,
  }))
}

export type SaveApartmentEstiOutcome =
  | { readonly ok: true; readonly changed: number }
  | {
      readonly ok: false
      readonly kind: 'invalid' | 'not_found'
      /** Field name to message; empty unless the values were invalid. */
      readonly issues: Readonly<Record<string, string>>
    }

export async function saveApartmentEsti(
  services: AppServices,
  apartmentId: string,
  values: unknown,
): Promise<SaveApartmentEstiOutcome> {
  const result = await updateApartmentEstiByOwner(apartmentId, values, {
    db: services.db,
  })
  if (result.ok) return { ok: true, changed: result.value.changed }
  return result.error.kind === 'invalid'
    ? { ok: false, kind: 'invalid', issues: { ...result.error.issues } }
    : { ok: false, kind: 'not_found', issues: {} }
}
