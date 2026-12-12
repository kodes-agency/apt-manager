// The server door of the check-in module: the queries on `check_in` and `guest`. Server code only; Start refuses a
// `*.server.*` file in the browser build.
export {
  acceptHouseRules,
  addGuest,
  clearHouseRulesRecord,
  confirmPrivacy,
  getCheckIn,
  getOrCreateCheckIn,
  listGuests,
  listGuestReminderFacts,
  listRegistrationGuests,
  markCheckInCompleted,
  markCheckInReleased,
  purgeStayGuestIdentities,
  reopenPurgedCheckIn,
  syncMinorFlags,
  updateGuest,
} from './repo'
export type { CheckInRecord, GuestRecord, RegistrationGuest } from './repo'
