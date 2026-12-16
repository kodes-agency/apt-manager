// The server door of the alerts module: the queries on the `alert` table. Server code only; Start refuses a
// `*.server.*` file in the browser build.
export {
  acknowledgeAlert,
  countOpenAlerts,
  countOpenUrgentAlerts,
  countUndeliveredAlerts,
  findAlert,
  hasOpenAlert,
  listAlertsDueForRepeat,
  listAlertsDueForSend,
  listOpenAlertPage,
  listOpenAlerts,
  listOpenAlertsForSubject,
  listResolvedAlertsSince,
  openAlertSignals,
  purgeResolvedAlertsBefore,
  raiseAlert,
  recordDelivery,
  resolveAlertsByDedupeKey,
  resolveAlertsOfKindsExcept,
  resolveOpenAlerts,
} from './repo'
export type { Alert, RaiseOutcome } from './repo'
