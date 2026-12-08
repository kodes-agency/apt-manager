// The server functions of the settings page (see settings-work.ts). Saving is a POST.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import {
  loadSettingsView,
  saveHouseRulesFromAdmin,
  saveSettings,
} from './settings-work'

const MAX_KEY_LENGTH = 60
const MAX_VALUE_LENGTH = 200
const MAX_KEYS = 30
const MAX_RULES_LENGTH = 20_000

export const getSettingsView = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(() => loadSettingsView(getServices()))

export const saveSettingsFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    z.object({
      values: z
        .record(
          z.string().max(MAX_KEY_LENGTH),
          z.union([z.string().max(MAX_VALUE_LENGTH), z.boolean()]),
        )
        .refine((values) => Object.keys(values).length <= MAX_KEYS),
    }),
  )
  .handler(({ data }) => saveSettings(getServices(), data.values))

export const saveHouseRulesFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    z.object({
      en: z.string().max(MAX_RULES_LENGTH),
      bg: z.string().max(MAX_RULES_LENGTH),
    }),
  )
  .handler(({ data }) => saveHouseRulesFromAdmin(getServices(), data))
