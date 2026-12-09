// House rules carry a version that goes up on every save, so a guest's acceptance records which rules they accepted.
import type { SettingValue } from './keys'
import type { RuleHighlight } from './rule-highlights'

export type HouseRules = NonNullable<SettingValue<'checkin.house_rules'>>

/** What the owner writes: the full text and the few rules shown as signs. */
export interface HouseRulesContent {
  readonly text: HouseRules['text']
  readonly highlights: readonly RuleHighlight[]
}

/** The value to store after the owner saves `content`: the old version plus one (1 when nothing was saved yet). */
export function nextHouseRules(
  current: HouseRules | null,
  content: HouseRulesContent,
): HouseRules {
  return {
    version: (current?.version ?? 0) + 1,
    text: content.text,
    highlights: [...content.highlights],
  }
}
