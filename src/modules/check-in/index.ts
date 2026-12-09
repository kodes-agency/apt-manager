// Public API of the check-in module's pure rules (online check-in validation, item 1.4). Import from here, not from
// model/ files, so the module's internals can move. Age and calendar-day checks live in #/shared (age, sofia-time);
// the ЕСТИ length limits in #/shared/esti-limits.
export {
  CHECK_IN_COMPLETED_BY,
  CHECK_IN_LOCALES,
  CHECK_IN_STATUSES,
  CITIZENSHIP_GROUPS,
  GUEST_ENTRY_METHODS,
  GUEST_STATUSES,
} from './model/code-lists'
export type { CheckInLocale } from './model/completion'
export { ADULT_AGE, isMinorOn } from './model/calendar'
export {
  evaluateCheckIn,
  guestCountStatus,
  type CheckInStatus,
  type CompletedBy,
  type CompletionBlocker,
  type CompletionInput,
  type CompletionResult,
  type GuestCountStatus,
  type GuestEntryMethod,
  type GuestSummary,
} from './model/completion'
export {
  effectiveGuestDates,
  validateGuestDates,
  type GuestOwnDates,
  type StayDates,
} from './model/guest-dates'
export {
  confirmGuest,
  type ConfirmedGuest,
  type GuestStatus,
} from './model/guest-status'
export {
  DOCUMENT_TYPES,
  IDENTITY_FIELDS,
  SEXES,
  identitySchema,
  parseIdentity,
  type DocumentType,
  type FieldError,
  type FieldName,
  type FieldWarning,
  type Identity,
  type IdentityField,
  type Sex,
} from './model/identity'
export {
  REQUIRED_FIELDS,
  type FieldRequirement,
  type GroupRules,
  type NameScript,
  type RequiredFieldsTable,
  type RuleField,
} from './model/required-fields'
export {
  assessGuest,
  validateGuest,
  type GuestAssessment,
  type GuestValidation,
  type ValidationContext,
} from './model/validate-guest'
export {
  IdentityDecryptionError,
  acceptHouseRules,
  addGuest,
  clearHouseRulesRecord,
  confirmPrivacy,
  eraseGuestIdentity,
  getCheckIn,
  getOrCreateCheckIn,
  listGuests,
  markCheckInCompleted,
  markCheckInReleased,
  purgeStayGuestIdentities,
  reopenPurgedCheckIn,
  syncMinorFlags,
  updateGuest,
} from './repo'
export type {
  CheckInDb,
  CheckInRecord,
  GuestChanges,
  GuestRecord,
  GuestRef,
  NewGuest,
} from './repo'
