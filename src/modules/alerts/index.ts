// The pure door of the alerts module: the kinds and catalogue, subjects, the rules for building, timing and
// repeating an alert, and the Notifier port. These rules import no Drizzle and no repo; the queries on the `alert`
// table are behind index.server.ts.
export { ALERT_KINDS } from './model/code-lists'
export type { AlertKind, RepeatMode } from './model/alert-kinds'
export { JOB_NAMES, KEYPAD_DEVICES, isJobName } from './model/alert-subject'
export type {
  AlertSubject,
  BookingIgnoredReason,
  JobName,
  KeypadDevice,
  NearStayChange,
  StayRef,
  SyncFailureReason,
} from './model/alert-subject'
export { isAdminUrl, splitAlertBody } from './model/admin-link'
export {
  buildAlert,
  dedupeKeyOf,
  problemReportAlertKey,
  stayAlertKey,
} from './model/build-alert'
export type { AlertDraft } from './model/build-alert'
export {
  channelsToSend,
  repeatChannels,
  repeatIntervalMinutes,
} from './model/delivery'
export type { ChannelOutcome } from './model/delivery'
export {
  checkinMissingDueAt,
  checkinMissingUrgentDueAt,
  estiReminderDueAt,
  isDue,
  arrivesWithin,
  linkFailureIsUrgent,
  linkUnopenedDueAt,
  needsEstiReminder,
} from './model/due-times'
export type { EstiReminderInput, LinkAlertSettings } from './model/due-times'
export { stopsRepeating } from './model/repeat'
export {
  OWNER_RESOLVABLE_KINDS,
  SOURCE_KINDS,
  ownerActionsFor,
} from './model/owner-actions'
export type { AlertSource, OwnerActions } from './model/owner-actions'
export { NOTIFY_ERROR_KINDS, toNotifyMessage } from './notifier'
export type {
  Notifier,
  NotifyChannel,
  NotifyError,
  NotifyMessage,
} from './notifier'
