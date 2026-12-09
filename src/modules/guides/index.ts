// The guides module's public face (the guidebook, spec 3.5): the block and guide rules, who sees which guide, and
// the repo the flows and the admin server work use. Other code imports only from here.
export {
  GUIDE_BLOCK_TYPES,
  GUIDE_CATEGORIES,
  GUIDE_STATUSES,
  GUIDE_VISIBILITIES,
} from './model/code-lists'

export type {
  Bilingual,
  BlockIssue,
  EditableBlockType,
  GuideBlockContent,
} from './model/blocks'
export {
  EDITABLE_BLOCK_TYPES,
  MAX_CHECKLIST_ITEMS,
  MAX_ITEM_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_STEP_LENGTH,
  MAX_STEPS,
  MAX_TEXT_LENGTH,
  MAX_VALUE_LENGTH,
} from './model/blocks'
export { MAX_LINK_LENGTH, isWebLink } from './model/link-safety'
export type { GuideCategory, GuideIssue, GuideVisibility } from './model/guide'
export {
  MAX_GUIDE_SORT_ORDER,
  MAX_TITLE_LENGTH,
  SLUG_PATTERN,
} from './model/guide'
export type { GuestGuideStage, GuideRules } from './model/visibility'
export { isGuideVisible } from './model/visibility'

export type {
  GuideRecord,
  GuideStatus,
  DeleteBlockError,
  GuideSummary,
  GuidesDb,
  MoveDirection,
  PublishError,
  SaveBlockError,
  SaveGuideError,
  StoredBlock,
} from './repo'
export {
  MAX_BLOCKS_PER_GUIDE,
  addBlock,
  countBlocksByGuide,
  createGuide,
  deleteBlock,
  deleteGuide,
  getGuide,
  getPublishedGuideBySlug,
  listGuides,
  listGuidesByIds,
  listPublishedGuides,
  moveBlock,
  publishGuide,
  readableGuideIds,
  unpublishGuide,
  updateBlock,
  updateGuide,
} from './repo'
