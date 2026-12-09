// The pure door of the check-in module (online check-in validation, item 1.4): the guest and completion rules, the
// identity fields and the required-fields table. These rules import no Drizzle and no repo, so the check-in pages
// can use the same rules as the server once this door is pure. It is not yet: the transitional block at the bottom
// re-exports three server names for an e2e test that cannot change yet, so loading this door loads the repo until
// that block goes (the registration rules reach it too, through isMinorOn). Age and calendar-day checks live in
// #/shared (age, sofia-time); the ЕСТИ length limits in #/shared/esti-limits. The queries are behind index.server.ts.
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
  REQUIRED_FIELDS,
  type RequiredFieldsTable,
} from './model/required-fields'
export {
  assessGuest,
  validateGuest,
  type ValidationContext,
} from './model/validate-guest'

// Server-only names still re-exported here because a file that cannot change yet imports them from this door:
// test/e2e/admin-ops.e2e.test.ts. They make this door load the repo, so delete this block once that file imports
// from './index.server'.
export { addGuest, getOrCreateCheckIn, updateGuest } from './index.server'
