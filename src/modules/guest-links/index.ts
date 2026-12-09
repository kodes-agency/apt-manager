// The pure door of the guest-links module: the link rules (issue, expiry, replace, cancel, write-back) and the fixed
// lists. These rules do no I/O and import no Drizzle and no repo; the queries are behind index.server.ts. Issuing a
// link draws and hashes its token with node:crypto, so this door is for server code and tests, not for pages.
export { GUEST_LINK_REVOKE_REASONS } from './model/code-lists'
export { parseGuestOrigin } from './model/guest-url'
export { issueLink } from './model/issue-link'
export { planExpiryUpdate } from './model/link-expiry'
export { planLinkForStay } from './model/link-for-stay'
export type { LinkStatusPlan } from './model/link-for-stay'
export { linkState } from './model/link-state'
export type { LinkState } from './model/link-state'
export { resolveLink } from './model/resolve-link'
export { planReplace } from './model/replace-link'
export type { ReplaceError } from './model/replace-link'
export { planReleaseHeld } from './model/cancel-link'
export {
  linkFailureSignal,
  writeEligibility,
  writeErrorKindOf,
} from './model/write-back'
export type {
  LinkFailureSignal,
  NotEligibleReason,
  WriteInstruction,
} from './model/write-back'
export type {
  GuestLinkRecord,
  LinkWriteErrorKind,
  StayForLink,
} from './model/types'
