// House rules carry a version that goes up on every save, so a guest's acceptance records which text they accepted.
import type { SettingValue } from './keys'

export type HouseRules = NonNullable<SettingValue<'checkin.house_rules'>>

/** The value to store after the owner saves `text`: the old version plus one (1 when nothing was saved yet). */
export function nextHouseRules(
  current: HouseRules | null,
  text: HouseRules['text'],
): HouseRules {
  return { version: (current?.version ?? 0) + 1, text }
}
