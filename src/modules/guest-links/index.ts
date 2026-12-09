// The pure door of the guest-links module: the link rules (issue, expiry, replace, cancel, write-back) and the fixed
// lists. These rules do no I/O and import no Drizzle and no repo; the queries are behind index.server.ts. Not yet
// safe in the browser, though: the transitional line at the bottom re-exports insertLink for e2e tests that cannot
// change yet, and the rules take linkExpiresAt from the stays door, which has a block of its own. Loading this door
// loads both repos until those go.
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
