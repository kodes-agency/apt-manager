// Public API of the guest links module: the pure rules (no I/O) and the fixed lists. Its repository will live
// inside this module and be exported from here too (D15); code outside src/modules/guest-links imports only this
// file (schema.ts is open only to other schema.ts files, for foreign keys).
export {
  GUEST_LINK_REVOKE_REASONS,
  LINK_WRITE_ERROR_KINDS,
} from './model/code-lists'
export { buildGuestUrl, parseGuestOrigin } from './model/guest-url'
export type { GuestOriginError } from './model/guest-url'
export { issueLink } from './model/issue-link'
export type {
  IssueLinkError,
  IssueLinkInput,
  IssuedLink,
  LinkSecret,
} from './model/issue-link'
export { planExpiryUpdate } from './model/link-expiry'
export type {
  ExpiryInput,
  ExpiryPlan,
  ExpiryPlanError,
} from './model/link-expiry'
export { planLinkForStay } from './model/link-for-stay'
export type {
  LinkForStayInput,
  LinkStatusError,
  LinkStatusPlan,
} from './model/link-for-stay'
export { isPastExpiry, linkState } from './model/link-state'
export type { LinkState } from './model/link-state'
export { GENERIC_UNAVAILABLE, resolveLink } from './model/resolve-link'
export type { ResolveFailure, ResolvedLink } from './model/resolve-link'
export { planReplace } from './model/replace-link'
export type {
  ReplaceError,
  ReplaceInput,
  ReplacePlan,
} from './model/replace-link'
export {
  planCancellation,
  planReinstate,
  planReleaseHeld,
} from './model/cancel-link'
export type { CancelPlan, ReinstatePlan } from './model/cancel-link'
export {
  linkFailureSignal,
  MAX_WRITE_TRIES,
  recordWriteFailure,
  recordWriteSuccess,
  writeAfterLookUp,
  writeEligibility,
  writeErrorKindOf,
} from './model/write-back'
export type {
  LinkFailureSignal,
  NotEligibleReason,
  ResolvedWrite,
  WriteBackInput,
  WriteEligibility,
  WriteInstruction,
} from './model/write-back'
export { recordOpen } from './model/record-open'
export type { OpenedTimes } from './model/record-open'
export type {
  GuestLinkRecord,
  LinkRevokeReason,
  LinkWriteErrorKind,
  StayForLink,
} from './model/types'
export {
  applyCancelPlan,
  applyReplacePlan,
  findCurrentLink,
  findLinkByTokenHash,
  getLinkUrl,
  insertLink,
  lastLinkWriteAt,
  listLinksNeedingWrite,
  lockStayLinks,
  markWriteFailed,
  markWriteSucceeded,
  purgeLinksExpiredBefore,
  recordLinkOpen,
  setLinkExpiry,
  tryLockStayLinks,
  unholdLink,
} from './repo'
export type {
  GuestLinksDb,
  GuestLinksTx,
  InsertLinkError,
  PendingWrite,
  ReplaceApplyError,
  WriteFailureError,
} from './repo'
