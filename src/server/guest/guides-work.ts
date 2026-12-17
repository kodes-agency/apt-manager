// The work of the guest guide page, as plain functions over AppServices so it can be tested against a real database.
// guides.ts opens the guest link first and then calls this with the stay it resolved to.
import { readGuestPageSettings } from '#/flows/guest-settings'
import { loadGuestGuide } from '#/flows/guest-guides'
import type { GuestGuide } from '#/flows/guest-guides'
import type { AppServices } from '#/flows/services'
import { SLUG_PATTERN } from '#/modules/guides'
import type { OpenedStay } from './problems-work'

export type GuestGuideAnswer =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'ok'; readonly guide: GuestGuide }

/**
 * The guide at `slug` if the stay may see it now. A slug that is not a guide address, a draft, another apartment's
 * guide or an after-check-in guide before check-in are all `not_found`.
 */
export async function loadGuestGuideAnswer(
  services: AppServices,
  opened: OpenedStay & { readonly linkUntil: number },
  slug: string,
  asset = false,
): Promise<GuestGuideAnswer> {
  if (!SLUG_PATTERN.test(slug)) return { kind: 'not_found' }
  const settings = await readGuestPageSettings(services.db)
  const guide = await loadGuestGuide(
    {
      stayId: opened.stayId,
      held: opened.held,
      slug,
      asset,
      linkUntil: opened.linkUntil,
    },
    {
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      stayTimes: settings.stayTimes,
    },
  )
  return guide === null ? { kind: 'not_found' } : { kind: 'ok', guide }
}
