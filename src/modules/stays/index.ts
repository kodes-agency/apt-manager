// Public face of the stays module: the Beds24 booking-source port, the stay read model and the pure stay rules
// (apply, phase, times). Code outside src/modules/stays imports only from here.
export { BEDS24_STATUSES, NO_SHOW_SOURCES } from './model/code-lists'
export { bookingSnapshotSchema } from './booking-source'
export type {
  Beds24Status,
  BookingChannel,
  BookingList,
  BookingSnapshot,
  BookingSource,
  GuestLinkItem,
  InvalidBooking,
  SourceError,
  WebhookError,
} from './booking-source'
export {
  NEW_STATUS_COUNTS_AS_BOOKED,
  NO_SHOW_SUB_STATUS,
  channelFromApiSourceId,
  isNoShow,
  placeRoom,
  stayStatusOf,
} from './model/beds24-mapping'
export type {
  ApartmentRoom,
  RoomMap,
  RoomPlacement,
  StayStatus,
} from './model/beds24-mapping'
export {
  DROP_TIME_OVERRIDE_ON_DATE_CHANGE,
  IGNORE_CANCELLED_BEFORE_SEEN,
  KEEP_LEAD_NAME_WHEN_MISSING,
  decideApply,
  eventRecordOf,
} from './model/apply'
export type {
  ApplyContext,
  ApplyDecision,
  EventRecord,
  IgnoreReason,
} from './model/apply'
export { PERSONAL_STAY_FIELDS, isWaitingForApartment } from './model/stay-facts'
export type {
  GuestCounts,
  NoShowSource,
  StayChange,
  StayChangeType,
  StayDatesPair,
  StayFacts,
} from './model/stay-facts'
export { stayRecordOf } from './model/stay-record'
export type { StayExtraColumns, StayRecord } from './model/stay-record'
export { STAY_PHASES, stayPhase } from './model/phase'
export type { PhaseSettings, PhaseStay, StayPhase } from './model/phase'
export {
  effectiveStayTimes,
  linkExpiresAt,
  settingsStayTimes,
} from './model/times'
export type {
  StayDates,
  StayTimeSettings,
  StayTimes,
  StoredStayTimes,
} from './model/times'
export {
  clearLeftEarly,
  clearStayPurge,
  clearOwnerNoShow,
  clearTimeOverride,
  getStayRecord,
  listStaysInWindow,
  loadApplyBasis,
  markFallbackShown,
  markLeftEarly,
  markNoShow,
  persistApply,
  purgeBeds24EventsBefore,
  purgeStayPersonalData,
  setLinkItemId,
  setTimeOverride,
} from './repo'
export type {
  ApplyBasis,
  ApplyWrite,
  Beds24EventSource,
  PersistApplyError,
  PersistedApply,
  LeadNameOptions,
  StayWindow,
  StaysDb,
} from './repo'
export {
  APARTMENT_ESTI_FIELDS,
  listApartments,
  parseApartmentEsti,
  updateApartmentEsti,
} from './apartments'
export { ALERTED_IGNORE_REASONS, listIgnoredBookings } from './ignored-bookings'
export type { AlertedIgnoreReason, IgnoredBooking } from './ignored-bookings'
export type {
  ApartmentEstiField,
  ApartmentEstiIssues,
  ApartmentEstiValues,
  ApartmentRecord,
} from './apartments'
