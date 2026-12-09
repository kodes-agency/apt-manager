// The access module's public face (architecture section 6): door-code rules, the status lists of schema.ts and the
// AccessProvider port. Other code imports only from here. Repo, server functions and components come later.

export type {
  AccessProvider,
  DeviceId,
  ProviderCode,
  ProviderCodeRequest,
  ProviderError,
  ProviderErrorKind,
} from './provider'
export { PROVIDER_ERROR_KINDS } from './provider'
export {
  GUEST_MESSENGER_ERROR_KINDS,
  type GuestMessage,
  type GuestMessenger,
  type GuestMessengerError,
  type GuestMessengerErrorKind,
} from './guest-messenger'

export {
  ACCESS_GRANT_LIVE_STATUSES,
  ACCESS_GRANT_REVOKE_REASONS,
  ACCESS_GRANT_STATUSES,
  ACCESS_POINT_KINDS,
  ACCESS_POINT_METHODS,
  ACCESS_POINT_PROVIDERS,
  ACCESS_POINT_ROLES,
  ACCESS_POINT_SHOW_FROM,
} from './model/code-lists'

export type {
  AccessPoint,
  AccessPointKind,
  AccessPointMethod,
  AccessPointRole,
  AccessPointShowFrom,
  AccessSettings,
  AccessStay,
  CodeWindow,
  Grant,
  GrantRevokeReason,
  GrantState,
  GrantStatus,
} from './model/types'
export { OWNER_REVOKE_REASONS, isLiveStatus } from './model/types'

export type { CreateDueInput, WindowError } from './model/timing'
export {
  CLAMP_START_TO_NEXT_MINUTE,
  CREATE_ON_EARLY_CHECK_IN,
  clampStart,
  codeWindow,
  createDueAt,
  isCreateDue,
  isProtected,
  isStayCodeProtected,
  nextFullMinute,
  unconfirmedAlertAt,
  windowMatches,
  windowsOverlap,
} from './model/timing'

export type {
  GeneratePinInput,
  PinError,
  PinRandom,
  ReplacedPin,
} from './model/pin'
export {
  MAX_PIN_DRAWS,
  PIN_MAX_LENGTH,
  PIN_MIN_LENGTH,
  SAME_DOOR_PIN_REUSE,
  cryptoPinRandom,
  generatePin,
  isTrivialPin,
  reusablePin,
} from './model/pin'

export {
  isOwnCode,
  keyNumberOf,
  nextKeyName,
  providerKeyName,
} from './model/key-name'

export type {
  GrantEvent,
  GrantEventType,
  GrantRules,
  TransitionError,
} from './model/grant-state'
export {
  ATTEMPT_FREE_REFUSALS,
  MAX_CREATE_ATTEMPTS,
  applyGrantEvent,
  wasSent,
} from './model/grant-state'

export type {
  AccessSignal,
  AccessSignalKind,
  OverlapQuery,
} from './model/signals'
export { overlapsAnotherStay } from './model/signals'

export type {
  DesiredGrant,
  DesiredInput,
  DesiredResult,
  StayAssessment,
} from './model/desired'
export { assessStay, codePointsFor, desiredGrants } from './model/desired'

export type {
  GrantTarget,
  NewDoorCode,
  NewDoorCodeError,
  NewDoorCodeInput,
  NewGrant,
  PinChange,
  PlanGrantInput,
  PlannedGrant,
} from './model/plan-grant'
export { newDoorCode, planGrant, takenPinsOn } from './model/plan-grant'

export type { DiffAction, DiffInput, DiffResult } from './model/diff'
export { diffGrants } from './model/diff'

export type {
  CopyDeletes,
  ReconcileAction,
  ReconcileInput,
  ReconcileResult,
} from './model/reconcile'
export {
  DELETE_BACKOFF_MINUTES,
  RESEND_AFTER_MINUTES,
  VERIFY_AFTER_DELETE_MINUTES,
  needsKeyList,
  reconcileWithKeypads,
} from './model/reconcile'

export type { CleanupDelete, CleanupInput } from './model/cleanup'
export {
  KEYPAD_CODE_LIMIT,
  KEYPAD_FULL_SHARE,
  isCleanupDue,
  keypadSignals,
  planDailyCleanup,
} from './model/cleanup'

export type {
  FallbackReason,
  GuestAccessView,
  ShowInput,
  ShownAccessPoint,
  ShownCode,
} from './model/show'
export { guestAccessView } from './model/show'

export type { ChatDecision, ChatInput } from './model/chat'
export { chatDecision } from './model/chat'

export type {
  AccessDb,
  AccessPointContent,
  ApplyContext,
  ApplyError,
  ApplyFailure,
  GuestAccessData,
  ReconcilerGrantsQuery,
} from './repo'
export {
  RECENT_GRANT_DAYS,
  applyDiffActions,
  hasLiveGrant,
  insertPlannedGrant,
  listAccessPoints,
  listGrantIdsForStay,
  loadAccessPointContent,
  loadGrantsForNewCode,
  loadGrantsForStay,
  loadGuestAccessData,
  loadReconcilerGrants,
  markChatSent,
  markGrantShown,
  purgeGrantPinsEndedBefore,
  transitionGrant,
} from './repo'

export type {
  AccessPointInput,
  AccessPointInstructions,
  AccessPointIssue,
} from './model/point-input'
export { parseAccessPointInput } from './model/point-input'
export type {
  AccessPointAdminRecord,
  SaveAccessPointError,
} from './point-admin'
export {
  createAccessPoint,
  listAccessPointRecords,
  revealStaticCode,
  updateAccessPoint,
} from './point-admin'
