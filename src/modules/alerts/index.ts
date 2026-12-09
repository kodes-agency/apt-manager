// Public API of the alerts module: the kinds and catalogue, subjects, rules, delivery bookkeeping, the Notifier port
// and the queries on the `alert` table (repo.ts; the table itself is in schema.ts). Code outside a module may import
// only its index (dependency-cruiser refuses imports by path).
export { ALERT_CATALOGUE, ALERT_KINDS } from './model/alert-kinds'
export type {
  AlertKind,
  AlertSeverity,
  KindDefaults,
  RepeatMode,
} from './model/alert-kinds'
export { ALERT_SUBJECT_TYPES } from './model/code-lists'
export {
  BATTERY_DEVICES,
  BOOKING_IGNORED_REASONS,
  JOB_NAMES,
  KEYPAD_DEVICES,
  NEAR_STAY_CHANGES,
  SYNC_FAILURE_REASONS,
  SYNC_SOURCES,
  isJobName,
} from './model/alert-subject'
export type {
  AlertSubject,
  BatteryDevice,
  BookingIgnoredReason,
  JobName,
  KeypadDevice,
  NearStayChange,
  StayRef,
  SubjectType,
  SyncFailureReason,
  SyncSource,
} from './model/alert-subject'
export { adminPathOf, adminUrlOf, isAdminUrl } from './model/admin-link'
export { alertText } from './model/alert-text'
export type { AlertText } from './model/alert-text'
export {
  buildAlert,
  classifyAlert,
  dedupeKeyOf,
  problemReportAlertKey,
  stayAlertKey,
  subjectKey,
} from './model/build-alert'
export type {
  AlertBuildError,
  AlertContext,
  AlertDraft,
  ClassifyContext,
  StayKeyedKind,
} from './model/build-alert'
export {
  applyDelivery,
  channelsToSend,
  needsDeliveryBanner,
  repeatChannels,
  repeatIntervalMinutes,
} from './model/delivery'
export type { ChannelOutcome, DeliveryState } from './model/delivery'
export {
  checkinMissingDueAt,
  checkinMissingUrgentDueAt,
  estiReminderDueAt,
  isArrivalWithin,
  isDue,
  linkFailureIsUrgent,
  linkUnopenedDueAt,
  needsEstiReminder,
} from './model/due-times'
export type { EstiReminderInput, LinkAlertSettings } from './model/due-times'
export { shouldRepeat, stopsRepeating } from './model/repeat'
export { upgradeOpenAlert } from './model/upgrade-open-alert'
export type { SeverityState } from './model/upgrade-open-alert'
export type { OpenAlertState } from './model/repeat'
export {
  APARTMENT_CODE_PATTERN,
  DEVICE_ID_PATTERN,
} from './model/validate-subject'
export { NOTIFY_ERROR_KINDS, toNotifyMessage } from './notifier'
export type {
  MessageOptions,
  MessageSource,
  Notifier,
  NotifyChannel,
  NotifyError,
  NotifyMessage,
  NotifyUrgency,
} from './notifier'
export {
  acknowledgeAlert,
  countOpenUrgentAlerts,
  countUndeliveredAlerts,
  findAlert,
  hasOpenAlert,
  listAlertsDueForRepeat,
  listAlertsDueForSend,
  listResolvedAlertsSince,
  listOpenAlerts,
  nextAlertCursor,
  purgeResolvedAlertsBefore,
  raiseAlert,
  recordDelivery,
  resolveAlertsByDedupeKey,
  resolveAlertsOfKindsExcept,
  resolveOpenAlerts,
} from './repo'
export type {
  Alert,
  AlertCursor,
  AlertSubjectRef,
  AlertsDb,
  RaiseOutcome,
} from './repo'
