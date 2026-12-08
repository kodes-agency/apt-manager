// An open alert has one row per dedupe key, so when its situation gets worse (a held code starts to overlap
// another stay, a link failure comes within 72 hours) the flow updates that row in place instead of inserting a
// second one, which the unique index would refuse. This is the pure rule for what the row becomes.
import type { AlertSeverity, RepeatMode } from './alert-kinds'

export interface SeverityState {
  readonly severity: AlertSeverity
  readonly repeats: RepeatMode
}

/**
 * The severity and repeat mode the open row should have now, or null when it should stay as it is. Only upgrades:
 * an alert the owner was already told is urgent does not become normal again while it is open, and a repeat mode
 * never gets weaker. After an upgrade the flow sends the alert on the channels it has not reached yet
 * (`channelsToSend`), so a normal alert that became urgent reaches Telegram.
 */
export function upgradeOpenAlert(
  open: SeverityState,
  next: SeverityState,
): SeverityState | null {
  const upgraded: SeverityState = {
    severity: next.severity === 'urgent' ? 'urgent' : open.severity,
    repeats: next.repeats > open.repeats ? next.repeats : open.repeats,
  }
  const changed =
    upgraded.severity !== open.severity || upgraded.repeats !== open.repeats
  return changed ? upgraded : null
}
