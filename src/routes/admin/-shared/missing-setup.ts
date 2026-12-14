// The words of the "setup missing" notice: one line per missing item, in the order the layout lists them. Plain
// words for the owner; the variable names are there so the fix is one Railway edit away. Also the lines of the calmer
// "paused on purpose" notice: a pause is a choice, so it is never listed as missing setup.
import type {
  MissingSetupItem,
  PausedStepItem,
} from '#/server/admin/layout-work'

export const MISSING_SETUP_WORDS: Readonly<
  Record<Extract<MissingSetupItem, string>, string>
> = {
  beds24:
    'Beds24 is not connected (BEDS24_REFRESH_TOKEN): no bookings come in and no guest links go out.',
  link_cutover:
    'Guest-link cut-over date (links.cutover_on) not set: no guest link is written to Beds24, and a missing link raises no alert. Set it under Settings when the shadow week ends.',
  switchbot:
    'SwitchBot is not connected (SWITCHBOT_TOKEN, SWITCHBOT_SECRET, ACCESS_CODE_PREFIX): no door codes are made.',
  alert_channel: 'No alert channel (Telegram or email): alerts reach nobody.',
  healthcheck:
    'No missed-job monitor is configured. Set HEALTHCHECK_PING_URL or enable HEALTHCHECK_CLOUDWATCH to detect a missed run.',
  house_rules:
    'No house rules are saved: guests finish check-in without accepting any. Write them under Settings, House rules.',
}

/** The items set on the Settings page; every other one is a Railway variable, which needs a redeploy. */
const SET_IN_SETTINGS: ReadonlySet<MissingSetupItem> = new Set([
  'link_cutover',
  'house_rules',
])

/** Whether the notice should end with "set the variables in Railway": only when a variable is missing. */
export function needsRailway(items: readonly MissingSetupItem[]): boolean {
  return items.some(
    (item) => typeof item === 'string' && !SET_IN_SETTINGS.has(item),
  )
}

export function missingSetupLines(
  items: readonly MissingSetupItem[],
): readonly string[] {
  return items.map((item) => {
    if (typeof item === 'string') return MISSING_SETUP_WORDS[item]
    const field =
      item.kind === 'esti_price' ? 'average night price' : 'place ID'
    return `Set the ЕСТИ ${field} for ${item.apartmentCode} in Settings.`
  })
}

/** One line per paused automation, in the layout's order. The server words each one with the switch that ends it. */
export function pausedLines(
  steps: readonly PausedStepItem[],
): readonly string[] {
  return steps.map((step) => step.words)
}
