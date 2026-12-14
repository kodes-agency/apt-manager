// The access points on the settings page: the list for the form (the lockbox code is never in it, only whether one
// is set), create, edit and the owner's reveal of a stored code. The checks and the encrypted storage are in the
// access module.
import type { AppServices } from '#/flows/services'
import { revealLockboxCode } from '#/flows/settings-owner-actions'
import {
  createAccessPoint,
  listAccessPointRecords,
  updateAccessPoint,
} from '#/modules/access/index.server'
import type {
  AccessPointAdminRecord,
  SaveAccessPointError,
} from '#/modules/access/index.server'
import { listGuides, listGuidesByIds } from '#/modules/guides/index.server'
import { listApartments } from '#/modules/stays/index.server'

export interface ApartmentOption {
  readonly id: string
  readonly code: string
}

/** A guide an access point can link to (its English title; drafts too, marked). */
export interface GuideOption {
  readonly id: string
  readonly title: string
  /** The guide's apartment; null for a shared guide. The form offers shared guides and the point's apartment's. */
  readonly apartmentId: string | null
  readonly isPublished: boolean
}

export interface AccessPointsView {
  readonly points: readonly AccessPointAdminRecord[]
  readonly apartments: readonly ApartmentOption[]
  readonly guides: readonly GuideOption[]
}

export async function loadAccessPointsView(
  services: AppServices,
): Promise<AccessPointsView> {
  const [points, apartments, guides] = await Promise.all([
    listAccessPointRecords(services.db),
    listApartments(services.db),
    listGuides(services.db),
  ])
  return {
    points,
    apartments: apartments.map(({ id, code }) => ({ id, code })),
    guides: guides.map((guide) => ({
      id: guide.id,
      title: guide.title.en,
      apartmentId: guide.apartmentId,
      isPublished: guide.status === 'published',
    })),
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

const WRONG_APARTMENT_GUIDE: SavePointOutcome = {
  ok: false,
  kind: 'invalid',
  issues: {
    guideId:
      "Choose a shared guide or one of this point's apartment: guests of other apartments would never see this one.",
  },
}

const textField = (value: unknown, name: string): string | null => {
  if (typeof value !== 'object' || value === null) return null
  const field: unknown = Object.getOwnPropertyDescriptor(value, name)?.value
  return typeof field === 'string' && field !== '' ? field : null
}

/**
 * A guide of another apartment would never show to this point's guests, so it is refused here (the form only offers
 * the right ones). A building-wide point (no apartment) takes shared guides only. An unknown guide is left to the
 * access module.
 */
async function guideFitsPoint(
  services: AppServices,
  value: unknown,
): Promise<boolean> {
  const guideId = textField(value, 'guideId')
  if (guideId === null) return true
  const found = (await listGuidesByIds(services.db, [guideId])).at(0)
  if (found === undefined || found.apartmentId === null) return true
  return found.apartmentId === textField(value, 'apartmentId')
}

/** `id` set: edit that point; unset: create. `value` is the form's values, checked by the access module. */
export async function saveAccessPoint(
  services: AppServices,
  id: string | null,
  value: unknown,
): Promise<SavePointOutcome> {
  if (!(await guideFitsPoint(services, value))) return WRONG_APARTMENT_GUIDE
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
