// The pure door of the check-in module (online check-in validation, item 1.4): the guest and completion rules, the
// identity fields and the required-fields table. These rules import no Drizzle and no repo, so the check-in pages
// can use the same rules as the server. Age and calendar-day checks live in #/shared (age, sofia-time); the ЕСТИ
// length limits in #/shared/esti-limits. The queries are behind index.server.ts.
export { ADULT_AGE, isMinorOn } from './model/calendar'
export { FIELD_ERROR_CODES, FIELD_WARNING_CODES } from './model/code-lists'
export {
  evaluateCheckIn,
  guestCountStatus,
  type CheckInLocale,
  type CheckInStatus,
  type CompletionBlocker,
  type GuestCountStatus,
  type GuestEntryMethod,
} from './model/completion'
export {
  confirmGuest,
  type ConfirmedGuest,
  type GuestStatus,
} from './model/guest-status'
export {
  DOCUMENT_TYPES,
  IDENTITY_FIELDS,
  SEXES,
  parseIdentity,
  type DocumentType,
  type FieldError,
  type FieldErrorCode,
  type FieldWarning,
  type FieldWarningCode,
  type Identity,
  type IdentityField,
} from './model/identity'
export {
  PRIVACY_NOTICE_TEXT_HASH,
  PRIVACY_NOTICE_VERSION,
} from './model/privacy-notice'
export {
  REQUIRED_FIELDS,
  fieldNeed,
  type FieldNeed,
  type GuestFacts,
  type RequiredFieldsTable,
  type RuleField,
} from './model/required-fields'
export {
  assessGuest,
  validateGuest,
  type ValidationContext,
} from './model/validate-guest'
