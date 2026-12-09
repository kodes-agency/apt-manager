// The message key of each guide category's name. The order the guest reads them in is the module's GUIDE_CATEGORIES.
import type { GuideCategory } from '#/modules/guides'

export const CATEGORY_LABELS = {
  building: 'categoryBuilding',
  entrance: 'categoryEntrance',
  area: 'categoryArea',
  apartment: 'categoryApartment',
} as const satisfies Record<GuideCategory, string>
