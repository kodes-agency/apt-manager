// Who sees the night contact on the access page (decision 80, refined). Pure, so the rule is tested without a server.
import type { GuestAccessPage } from '#/flows/load-guest-access'

/** True when the page shows a code at a door or may offer "Code not working?", so the guest may need the night contact. */
export function showsDoorCode(page: GuestAccessPage): boolean {
  return (
    page.reportWindow !== null ||
    page.items.some(
      (item) => !item.isFallback && ['pin', 'static'].includes(item.code.kind),
    )
  )
}

/**
 * The night contact the access page carries, or null. It shows with a door code (the "Code not working?" dialog),
 * and from the arrival day on also without one, so a guest stuck before check-in can still reach the host: before the
 * arrival day the booking chat is the channel (product spec 3.6), so nothing shows then. `isReportingOpen` is the
 * same gate as the "Report a problem" link: a booked stay, not held, from the arrival day.
 */
export function nightContactFor(
  page: GuestAccessPage,
  isReportingOpen: boolean,
  emergencyPhone: string | null,
): string | null {
  return showsDoorCode(page) || isReportingOpen ? emergencyPhone : null
}
