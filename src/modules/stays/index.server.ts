// The server door of the stays module: the queries on `stay`, `apartment` and `beds24_event`, and the owner's
// apartment settings. Server code only; Start refuses a `*.server.*` file in the browser build.
export {
  getStayRecord,
  getStayRecordForUpdate,
  listStaysInWindow,
  loadApplyBasis,
} from './repo'
export type { ApplyBasis, Beds24EventSource, StayWindow } from './repo'
export {
  clearLeftEarly,
  clearOwnerNoShow,
  clearStayPurge,
  clearTimeOverride,
  markFallbackShown,
  markLeftEarly,
  markNoShow,
  persistApply,
  purgeBeds24EventsBefore,
  purgeStayPersonalData,
  setEstiPortalConfirmation,
  setLinkItemId,
  setTimeOverride,
} from './repo-writes'
export type { PersistApplyError } from './repo-writes'
export {
  getApartmentCode,
  getArrivalApartment,
  getApartmentWifiForPreview,
  getStayWifi,
  listApartmentWifi,
  listApartments,
  parseApartmentEsti,
  updateApartmentEsti,
  updateApartmentWifi,
} from './apartments'
export type {
  ApartmentEstiIssues,
  ApartmentRecord,
  ApartmentWifi,
  WifiView,
} from './apartments'
export { listIgnoredBookings } from './ignored-bookings'
export type { AlertedIgnoreReason } from './ignored-bookings'
