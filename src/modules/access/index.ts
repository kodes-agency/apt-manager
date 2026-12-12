// The pure door of the access module (architecture section 6): the door-code rules, the AccessProvider and
// GuestMessenger ports and the types the flows pass around. Safe in the browser: no Drizzle, no repo, no
// node:crypto. The queries, the access-point admin and the PIN randomness are behind index.server.ts.
export type {
  AccessProvider,
  DeviceId,
  ProviderCode,
  ProviderCodeRequest,
  ProviderError,
  ProviderErrorKind,
} from './provider'
export { DEVICE_ID_PATTERN } from './provider'
export type {
  GuestMessage,
  GuestMessenger,
  GuestMessengerError,
  GuestMessengerErrorKind,
} from './guest-messenger'

export { ACCESS_GRANT_REVOKE_REASONS } from './model/code-lists'

export type {
  AccessPoint,
  AccessPointKind,
  AccessSettings,
  AccessStay,
  CodeWindow,
  Grant,
  GrantStatus,
} from './model/types'
export { isLiveStatus } from './model/types'
export { codeWindow, isStayCodeProtected, wasShown } from './model/timing'
export type { PinRandom } from './model/pin'
export { isOwnCode } from './model/key-name'
export type { GrantEvent, GrantRules } from './model/grant-state'
export { ATTEMPT_FREE_REFUSALS } from './model/grant-state'
export type { AccessSignal } from './model/signals'
export { codePointsFor, staySignals } from './model/desired'
export type { NewGrant, PinChange } from './model/plan-grant'
export { planNewDoorCode, planGrant, takenPinsOn } from './model/plan-grant'
export type { DiffAction, DiffInput } from './model/diff'
export { diffGrants } from './model/diff'
export type { CopyDeletes, ReconcileAction } from './model/reconcile'
export { needsKeyList, reconcileWithKeypads } from './model/reconcile'
export { isCleanupDue, keypadSignals, planDailyCleanup } from './model/cleanup'
export type {
  FallbackReason,
  GuestAccessView,
  ShownAccessPoint,
} from './model/show'
export { guestAccessView } from './model/show'
export { chatDecision, hasPlatformChat } from './model/chat'
export type { AccessPointLabel } from './model/label'
export { accessPointTitle } from './model/label'
