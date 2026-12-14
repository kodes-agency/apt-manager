// The server door of the settings module: typed reads with defaults, and validated writes with an audit row in the
// same transaction. Server code only; Start refuses a `*.server.*` file in the browser build.
export {
  getSetting,
  getSettings,
  hasSetting,
  saveHouseRules,
  setSetting,
} from './repo'
export type { SaveHouseRulesOptions, SettingError, SettingsDb } from './repo'
