// The pure door of the check-in module (online check-in validation, item 1.4): the guest and completion rules, the
// identity fields and the required-fields table. Safe in the browser: no Drizzle, no repo, so the check-in pages can
// use the same rules as the server. Age and calendar-day checks live in #/shared (age, sofia-time); the ЕСТИ length
// limits in #/shared/esti-limits. The queries are behind index.server.ts.
export { ADULT_AGE, isMinorOn } from './model/calendar'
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
  type FieldWarning,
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
