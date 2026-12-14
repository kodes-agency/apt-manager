// The pure door of the settings module: the setting keys with their defaults and schemas, and the house-rules types
// and limits. These import no Drizzle and no repo, so the settings pages can use the same limits as the server. The
// typed reads with defaults and the validated writes with an audit row are behind index.server.ts.
export { SETTING_KEYS, defaultFor, isSettingKey } from './model/keys'
export type { SettingIssues, SettingKey, SettingValue } from './model/keys'
export type { HouseRules, HouseRulesContent } from './model/house-rules'
export {
  MAX_RULE_DETAIL,
  MAX_RULE_HIGHLIGHTS,
  MAX_RULE_TITLE,
  RULE_KINDS,
  RULE_SIGNS,
} from './model/rule-highlights'
export type { RuleHighlight, RuleKind, RuleSign } from './model/rule-highlights'
