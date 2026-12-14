// The server functions of the settings page (see settings-work.ts). Saving is a POST.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import {
  MAX_RULE_DETAIL,
  MAX_RULE_HIGHLIGHTS,
  MAX_RULE_TITLE,
  RULE_KINDS,
  RULE_SIGNS,
} from '#/modules/settings'
import {
  loadSettingsView,
  saveHouseRulesFromAdmin,
  saveSettings,
} from './settings-work'

const MAX_KEY_LENGTH = 60
const MAX_VALUE_LENGTH = 200
const MAX_KEYS = 30
const MAX_RULES_LENGTH = 20_000

const formValue = z.union([z.string().max(MAX_VALUE_LENGTH), z.boolean()])
const formValues = z
  .record(z.string().max(MAX_KEY_LENGTH), formValue)
  .refine((values) => Object.keys(values).length <= MAX_KEYS)

const ruleTitle = z.string().max(MAX_RULE_TITLE)
const ruleDetail = z.string().max(MAX_RULE_DETAIL)
const ruleHighlight = z.strictObject({
  sign: z.enum(RULE_SIGNS),
  kind: z.enum(RULE_KINDS),
  title: z.strictObject({ en: ruleTitle, bg: ruleTitle }),
  detail: z.strictObject({ en: ruleDetail, bg: ruleDetail }),
})

export const getSettingsView = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(() => loadSettingsView(getServices()))

export const saveSettingsFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    z.object({
      values: formValues,
      // What the page loaded. Optional: a page from before this check has no field, and its save goes unchecked.
      loaded: formValues.optional(),
    }),
  )
  .handler(({ data }) => saveSettings(getServices(), data.values, data.loaded))

export const saveHouseRulesFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    z.object({
      en: z.string().max(MAX_RULES_LENGTH),
      bg: z.string().max(MAX_RULES_LENGTH),
      highlights: z.array(ruleHighlight).max(MAX_RULE_HIGHLIGHTS),
      // The version the page loaded. Optional: a page from before this check has no field, and its save goes unchecked.
      expectedVersion: z.number().int().nullable().optional(),
    }),
  )
  .handler(({ data }) => saveHouseRulesFromAdmin(getServices(), data))
