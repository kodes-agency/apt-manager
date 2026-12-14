// The name guests see for an access point, in their language. The owner types the name in English and, optionally,
// in Bulgarian; the two are stored together as the label. Points saved before the label existed, or without a
// Bulgarian name, have none and show the name on both languages' pages.
import type { Locale } from '#/shared/locale'

/** The guest-facing name in both languages (`access_point.label`). */
export interface AccessPointLabel {
  readonly en: string
  readonly bg: string
}

/** The label stored for a name and an optional Bulgarian name: none without a Bulgarian name. */
export function labelOf(
  name: string,
  nameBg: string | undefined,
): AccessPointLabel | null {
  const bg = nameBg?.trim() ?? ''
  return bg === '' ? null : { en: name, bg }
}

/** The title of an access point on a guest page (and in the guest's chat message) in `locale`. */
export function accessPointTitle(
  point: { readonly name: string; readonly label: AccessPointLabel | null },
  locale: Locale,
): string {
  const title = point.label?.[locale] ?? ''
  return title === '' ? point.name : title
}
