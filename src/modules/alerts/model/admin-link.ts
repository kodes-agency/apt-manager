// The admin link at the end of every alert. The caller never supplies one: it is built here from the admin origin, a
// closed list of admin pages and row ids, so no name, token or other text can ride in a path, query or fragment.
import { isAlertPath } from '#/shared/owner-links'
import type { AlertSubject } from './alert-subject'

const ADMIN_HOME = '/admin'
// The pages an alert may point at (the admin routes serve these paths).
const ALERTS_PAGE = `${ADMIN_HOME}/alerts`
const SETTINGS_PAGE = `${ADMIN_HOME}/settings`
const STAYS_PAGE = `${ADMIN_HOME}/stays`
const PROBLEMS_PAGE = `${ADMIN_HOME}/problems`

/**
 * The admin path an alert about this subject points at: the stay page, the problems page (a problem report, where the
 * owner reads and resolves it), the settings page, or the alerts page.
 */
export function adminPathOf(subject: AlertSubject): string {
  switch (subject.kind) {
    case 'times_not_set':
    case 'no_access_point':
    case 'door_codes_paused':
      return SETTINGS_PAGE
    case 'problem_report':
      return PROBLEMS_PAGE
    case 'device_offline':
    case 'battery_low':
    case 'keypad_nearly_full':
    case 'device_missing':
    case 'switchbot_calls_high':
    case 'sync_failing':
    case 'job_stale':
    case 'unknown_room':
    case 'booking_ignored':
      return ALERTS_PAGE
    default:
      return `${STAYS_PAGE}/${subject.stay.id}`
  }
}

/** The full admin link for a subject. The origin and the subject must be valid (see validate-subject.ts). */
export function adminUrlOf(subject: AlertSubject, adminOrigin: string): string {
  return `${adminOrigin}${adminPathOf(subject)}`
}

/**
 * Whether `url` is exactly a link `adminUrlOf` could have built on this origin. The check parses the URL and then
 * demands that the text equals origin + path: any query, fragment, user info, percent-encoding, dot segment, tab,
 * backslash or control character makes the two differ, so such a link is refused.
 */
export function isAdminUrl(url: string, adminOrigin: string): boolean {
  if (!URL.canParse(url) || !URL.canParse(adminOrigin)) return false
  const parsed = new URL(url)
  const bare = new URL(adminOrigin).origin === adminOrigin
  return (
    bare &&
    parsed.origin === adminOrigin &&
    url === `${adminOrigin}${parsed.pathname}` &&
    isAlertPath(parsed.pathname)
  )
}

/** Split only a recognised final link from the message. An alert can outlive a domain move.
 * The old origin can identify the path but never becomes the destination of a new button. */
export function splitAlertBody(
  body: string,
  adminOrigin: string | undefined,
  previousAdminOrigin?: string,
): { content: string; text: string; adminUrl?: string } {
  const start = body.lastIndexOf('\n') + 1
  const last = body.slice(start)
  if (!adminOrigin) return { content: body, text: body }
  const link =
    previousAdminOrigin && isAdminUrl(last, previousAdminOrigin)
      ? adminOrigin + last.slice(previousAdminOrigin.length)
      : last
  if (!isAdminUrl(link, adminOrigin)) return { content: body, text: body }
  const prefix = body.slice(0, start)
  return { content: prefix.slice(0, -1), text: prefix + link, adminUrl: link }
}
