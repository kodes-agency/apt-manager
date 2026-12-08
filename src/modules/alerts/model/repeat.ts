// The repeat rule: should an open alert be sent again now? Repeats go to Telegram only, so only urgent alerts repeat.
import type { AlertSeverity, RepeatMode } from './alert-kinds'

const MS_PER_MINUTE = 60_000

export interface OpenAlertState {
  readonly severity: AlertSeverity
  readonly repeats: RepeatMode
  readonly lastSentAt: Date | null
  readonly acknowledgedAt: Date | null
  readonly resolvedAt: Date | null
}

/** True when the alert must not be sent again: resolved, not repeating, or mode 1 and acknowledged. */
export function stopsRepeating(alert: OpenAlertState): boolean {
  if (alert.resolvedAt !== null) return true
  if (alert.repeats === 0 || alert.severity !== 'urgent') return true
  // Mode 1 ends when the owner taps "acknowledge"; mode 2 (overlapping held or unverified code) does not.
  return alert.repeats === 1 && alert.acknowledgedAt !== null
}

/** True when the alert is open, still repeats, and `repeatMinutes` have passed since it was last sent. */
export function shouldRepeat(
  alert: OpenAlertState,
  now: Date,
  repeatMinutes: number,
): boolean {
  if (!Number.isInteger(repeatMinutes) || repeatMinutes <= 0) {
    throw new Error(
      'Repeat interval must be a whole number of minutes above zero',
    )
  }
  // Never sent means the first delivery is still due: that is not a repeat.
  if (stopsRepeating(alert) || alert.lastSentAt === null) return false
  return (
    now.getTime() - alert.lastSentAt.getTime() >= repeatMinutes * MS_PER_MINUTE
  )
}
