// The settings the guest pages need, read once per request (defaults come from the settings module).
import { getSettings } from '#/modules/settings/index.server'
import type { StayTimeSettings } from '#/modules/stays'
import type { AppDb } from '#/platform/db/client'

const GUEST_PAGE_KEYS = [
  'stay.check_in_time',
  'stay.check_out_time',
  'contact.emergency_phone',
  'alerts.link_failure_urgent_hours',
] as const

export interface GuestPageSettings {
  readonly stayTimes: StayTimeSettings
  /** `contact.emergency_phone` (decision 80): the night contact, or null when the owner has not set one. */
  readonly emergencyPhone: string | null
  /** `alerts.link_failure_urgent_hours`, which the alert builder takes for every alert. */
  readonly linkFailureUrgentHours: number
}

export async function readGuestPageSettings(
  db: AppDb,
): Promise<GuestPageSettings> {
  const s = await getSettings(db, GUEST_PAGE_KEYS)
  return {
    stayTimes: {
      checkInTime: s['stay.check_in_time'],
      checkOutTime: s['stay.check_out_time'],
    },
    emergencyPhone: s['contact.emergency_phone'],
    linkFailureUrgentHours: s['alerts.link_failure_urgent_hours'],
  }
}
