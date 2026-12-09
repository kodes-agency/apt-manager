// The settings module's public face: typed reads with defaults, validated writes with an audit row.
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
export { getSetting, getSettings, saveHouseRules, setSetting } from './repo'
export type { SettingError, SettingsDb } from './repo'
