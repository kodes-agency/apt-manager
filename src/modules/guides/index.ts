// The pure door of the guides module (the guidebook, spec 3.5): the block and guide rules, which link opens a web
// page, and who sees which guide. Safe in the browser: no Drizzle, no repo. The queries are behind index.server.ts.
export {
  parseBlockInput,
  blockPhotoIds,
  MAX_STEPS,
  MAX_ROUTE_LENGTH,
  MAX_VALUE_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_STEP_LENGTH,
} from './model/blocks'
export { arrivalType, isArrivalBlock } from './model/arrival'
export { GUIDE_CATEGORIES } from './model/code-lists'
export type { GuideStatus } from './model/code-lists'
export type {
  ArrivalDetails,
  Bilingual,
  BlockIssue,
  EditableBlockType,
  GuideBlockContent,
} from './model/blocks'
export { isWebLink } from './model/link-safety'
export type { GuideCategory, GuideIssue, GuideVisibility } from './model/guide'
export { SLUG_PATTERN } from './model/guide'
export type { GuestGuideStage } from './model/visibility'
export { isGuideVisible } from './model/visibility'
