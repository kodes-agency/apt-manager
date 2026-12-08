// The settings module's public face: typed reads with defaults, validated writes with an audit row.
export { SETTING_KEYS, defaultFor, isSettingKey } from './model/keys'
export type { SettingIssues, SettingKey, SettingValue } from './model/keys'
export type { HouseRules } from './model/house-rules'
export { getSetting, getSettings, saveHouseRules, setSetting } from './repo'
export type { SettingError, SettingsDb } from './repo'
