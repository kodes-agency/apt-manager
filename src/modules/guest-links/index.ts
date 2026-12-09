// The pure door of the guest-links module: the link rules (issue, expiry, replace, cancel, write-back) and the fixed
// lists. No I/O and safe in the browser: no Drizzle, no repo. The queries are behind index.server.ts.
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

// A server-only name still re-exported here because files that cannot change yet import it from this door:
// test/e2e/guest-check-in.e2e.test.ts and test/e2e/guest-scanner.e2e.test.ts. It makes this door load the repo, so
// delete this line once those files import from './index.server'.
export { insertLink } from './index.server'
