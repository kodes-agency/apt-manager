// The settings the scheduled jobs and the webhook pass to the flows, read from the settings repo in one query per run
// (or per webhook request) and shaped into each flow's settings type. Defaults come from the settings module.
import type { AccessSettings } from '#/modules/access'
import { getSettings } from '#/modules/settings/index.server'
import type { StayTimeSettings } from '#/modules/stays'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import { loadRoomMap } from './apply-booking'
import type { ApplyBookingSettings } from './apply-booking'
import type { RetentionSettings } from './purge-expired'
import type { AlertCheckSettings } from './run-alert-checks'
import { pausesOf } from './scheduled/pauses'
import type { OwnerPauses, PauseSwitches, Pauses } from './scheduled/pauses'
import type { AppServices } from './services'

const JOB_KEYS = [
  'beds24.property_id',
  'stay.check_in_time',
  'stay.check_out_time',
  'access.lead_hours',
  'access.alert_hours',
  'access.late_alert_minutes',
  'access.protect_hours',
  'access.delete_attempts',
  'access.pin_length',
  'access.battery_low_percent',
  'alerts.repeat_minutes',
  'alerts.late_booking_delay_minutes',
  'alerts.link_failure_urgent_hours',
  'alerts.link_unopened_hours',
  'alerts.checkin_missing_hours',
  'alerts.checkin_missing_urgent_hours',
  'jobs.monitor_grace_minutes',
  'links.cutover_on',
  'esti.reminder_time',
  'automation.door_codes_paused',
  'automation.guest_messages_paused',
] as const

const PAUSE_KEYS = [
  'automation.door_codes_paused',
  'automation.guest_messages_paused',
] as const

const RETENTION_KEYS = [
  'retention.id_days',
  'retention.cancelled_grace_days',
  'retention.problem_days',
] as const

const SYNC_KEYS = [
  'beds24.property_id',
  'beds24.virtual_room_ids',
  'stay.check_in_time',
  'stay.check_out_time',
  'links.grace_days',
  'access.protect_hours',
  'alerts.link_failure_urgent_hours',
] as const

export interface JobSettings {
  /** `beds24.property_id`. */
  readonly propertyId: number
  readonly access: AccessSettings
  readonly stayTimes: StayTimeSettings
  /** `links.cutover_on`; null while empty (shadow week: links created, none written). */
  readonly cutoverOn: string | null
  readonly alertChecks: AlertCheckSettings
  /** `alerts.repeat_minutes`. */
  readonly repeatMinutes: number
  /** `alerts.link_failure_urgent_hours`. */
  readonly linkFailureUrgentHours: number
  /** `access.battery_low_percent`: the daily battery check's threshold. */
  readonly batteryLowPercent: number
  /**
   * `automation.door_codes_paused` and `automation.guest_messages_paused`: the owner's pauses. A job ORs them with the
   * environment switches through `pausesOf` (scheduled/pauses.ts).
   */
  readonly ownerPauses: OwnerPauses
}

export interface SyncSettings {
  readonly apply: ApplyBookingSettings
  /** `alerts.link_failure_urgent_hours` (for the alerts the sync raises). */
  readonly linkFailureUrgentHours: number
}

export async function readJobSettings(db: AppDb): Promise<JobSettings> {
  const s = await getSettings(db, JOB_KEYS)
  return {
    propertyId: s['beds24.property_id'],
    access: {
      leadHours: s['access.lead_hours'],
      alertHours: s['access.alert_hours'],
      lateAlertMinutes: s['access.late_alert_minutes'],
      protectHours: s['access.protect_hours'],
      deleteAttempts: s['access.delete_attempts'],
      pinLength: s['access.pin_length'],
    },
    stayTimes: {
      checkInTime: s['stay.check_in_time'],
      checkOutTime: s['stay.check_out_time'],
    },
    cutoverOn: s['links.cutover_on'] === '' ? null : s['links.cutover_on'],
    alertChecks: {
      linkUnopenedHours: s['alerts.link_unopened_hours'],
      checkinMissingHours: s['alerts.checkin_missing_hours'],
      lateBookingDelayMinutes: s['alerts.late_booking_delay_minutes'],
      checkinMissingUrgentHours: s['alerts.checkin_missing_urgent_hours'],
      estiReminderTime: s['esti.reminder_time'],
      cutoverOn: s['links.cutover_on'] === '' ? null : s['links.cutover_on'],
      monitorGraceMinutes: s['jobs.monitor_grace_minutes'],
    },
    repeatMinutes: s['alerts.repeat_minutes'],
    linkFailureUrgentHours: s['alerts.link_failure_urgent_hours'],
    batteryLowPercent: s['access.battery_low_percent'],
    ownerPauses: {
      door_codes: s['automation.door_codes_paused'],
      guest_messages: s['automation.guest_messages_paused'],
    },
  }
}

/**
 * What is paused right now, from the environment switches and the owner's settings: for the admin header and the
 * owner's actions, which word their answers by it. The jobs read the same settings with the rest of theirs.
 */
export async function readPauses(
  services: PauseSwitches & Pick<AppServices, 'db'>,
): Promise<Pauses> {
  const s = await getSettings(services.db, PAUSE_KEYS)
  return pausesOf(services, {
    door_codes: s['automation.door_codes_paused'],
    guest_messages: s['automation.guest_messages_paused'],
  })
}

/**
 * Settings for apply-booking (webhook and pull). Without `GUEST_ORIGIN` the origin is left empty, so issuing a guest
 * link fails and is logged per stay (`guest_link_issue_failed`) while the stay itself is still applied; a later
 * apply issues the link once the variable is set. The admin origin is never used in its place.
 */
export async function readSyncSettings(
  db: AppDb,
  guestOrigin: string | null,
  adminOrigin: string,
): Promise<SyncSettings> {
  const s = await getSettings(db, SYNC_KEYS)
  if (guestOrigin === null) {
    logInfo('integration_not_configured', { integration: 'guest_origin' })
  }
  return {
    apply: {
      propertyId: s['beds24.property_id'],
      rooms: await loadRoomMap(db, s['beds24.virtual_room_ids']),
      stayTimes: {
        checkInTime: s['stay.check_in_time'],
        checkOutTime: s['stay.check_out_time'],
      },
      graceDays: s['links.grace_days'],
      guestOrigin: guestOrigin ?? '',
      protectHours: s['access.protect_hours'],
      adminOrigin,
      linkFailureUrgentHours: s['alerts.link_failure_urgent_hours'],
    },
    linkFailureUrgentHours: s['alerts.link_failure_urgent_hours'],
  }
}

/** The retention settings purge-expired reads each night (data-model.md, Retention). */
export async function readRetentionSettings(
  db: AppDb,
): Promise<RetentionSettings> {
  const s = await getSettings(db, RETENTION_KEYS)
  return {
    idDays: s['retention.id_days'],
    cancelledGraceDays: s['retention.cancelled_grace_days'],
    problemDays: s['retention.problem_days'],
  }
}
