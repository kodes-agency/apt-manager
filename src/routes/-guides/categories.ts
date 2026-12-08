// The guide categories in the order the guest reads them (spec 3.5: building, entrance, area, then the apartment's
// own notes), with the message key of each one's name.
import type { GuideCategory } from '#/modules/guides'

export const CATEGORY_ORDER: readonly GuideCategory[] = [
  'building',
  'entrance',
  'area',
  'apartment',
]

export const CATEGORY_LABELS = {
  building: 'categoryBuilding',
  entrance: 'categoryEntrance',
  area: 'categoryArea',
  apartment: 'categoryApartment',
} as const satisfies Record<GuideCategory, string>
