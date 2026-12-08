// The words of the "setup missing" notice: one line per missing item, in the order the layout lists them. Plain
// words for the owner; the variable names are there so the fix is one Railway edit away.
import type { MissingSetupItem } from '#/server/admin/layout-work'

export const MISSING_SETUP_WORDS: Readonly<Record<MissingSetupItem, string>> = {
  beds24:
    'Beds24 is not connected (BEDS24_REFRESH_TOKEN): no bookings come in and no guest links go out.',
  link_cutover:
    'Guest-link cut-over date (links.cutover_on) not set: no guest link is written to Beds24, and a missing link raises no alert. Set it under Settings when the shadow week ends.',
  switchbot:
    'SwitchBot is not connected (SWITCHBOT_TOKEN, SWITCHBOT_SECRET, ACCESS_CODE_PREFIX): no door codes are made.',
  alert_channel: 'No alert channel (Telegram or email): alerts reach nobody.',
  healthcheck:
    'The external monitor is not set (HEALTHCHECK_PING_URL): nobody is told if this server stops.',
}

export function missingSetupLines(
  items: readonly MissingSetupItem[],
): readonly string[] {
  return items.map((item) => MISSING_SETUP_WORDS[item])
}
