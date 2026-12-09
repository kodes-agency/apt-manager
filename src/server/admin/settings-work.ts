// The settings page: every owner-editable key in its group, saved a group at a time. Each key is judged by its own
// schema in src/modules/settings (setSetting), and each change writes `settings_changed` with the key name only.
// All keys of a form are checked before any is stored, so a form with one bad value stores nothing. Errors name
// the key and the schema's message, never the value. Also the house rules editor and a read-only list of which
// outside services this deployment has set up (names only, no keys or addresses).
import type { AppServices } from '#/flows/services'
import { lockNamedXact } from '#/platform/db/lock-timeout'
import {
  CHANGED_ELSEWHERE,
  CHANGED_ELSEWHERE_MESSAGE,
} from '#/shared/changed-elsewhere'
import {
  MAX_RULE_DETAIL,
  MAX_RULE_HIGHLIGHTS,
  MAX_RULE_TITLE,
} from '#/modules/settings'
import {
  getSettings,
  saveHouseRules,
  setSetting,
} from '#/modules/settings/index.server'
import type { SettingsDb } from '#/modules/settings/index.server'
import type { RuleHighlight, SettingKey } from '#/modules/settings'
import {
  EDITABLE_KEYS,
  FIELD_SPECS,
  SETTING_GROUPS,
  fromFormValue,
  isEditableKey,
  toFormValue,
} from './settings-fields'
import type {
  EditableKey,
  FieldInput,
  FormValue,
  SettingGroupId,
} from './settings-fields'

export interface SettingFieldView {
  readonly key: EditableKey
  readonly label: string
  readonly hint: string | null
  readonly input: FieldInput
  readonly unit: string | null
  readonly value: FormValue
}

export interface SettingGroupView {
  readonly id: SettingGroupId
  readonly title: string
  readonly intro: string
  readonly fields: readonly SettingFieldView[]
}

export interface HouseRulesView {
  /** Null until the first save. */
  readonly version: number | null
  readonly en: string
  readonly bg: string
  /** The rules shown to guests as signs, in the owner's order. */
  readonly highlights: readonly RuleHighlight[]
  /** How many rules may be highlighted, and how long a title and a detail line may be. */
  readonly limits: {
    readonly rules: number
    readonly title: number
    readonly detail: number
  }
}

export interface ConnectionView {
  readonly name: string
  readonly isConfigured: boolean
  readonly note: string
}

export interface SettingsView {
  readonly groups: readonly SettingGroupView[]
  readonly houseRules: HouseRulesView
  readonly connections: readonly ConnectionView[]
}

const ALL_KEYS: readonly SettingKey[] = [
  ...EDITABLE_KEYS,
  'checkin.house_rules',
]

function connectionsOf(services: AppServices): readonly ConnectionView[] {
  const row = (
    name: string,
    isConfigured: boolean,
    note: string,
  ): ConnectionView => ({ name, isConfigured, note })
  return [
    row(
      'Beds24',
      services.bookingSource !== null,
      'Bookings, guest links, chat',
    ),
    row('SwitchBot', services.access !== null, 'Door codes'),
    row('Telegram', services.notifiers.telegram !== undefined, 'Urgent alerts'),
    row('Email', services.notifiers.email !== undefined, 'All alerts'),
    row(
      'Healthchecks',
      services.pingHealthcheck !== null,
      'Stopped-jobs monitor',
    ),
    row(
      'Guest address',
      services.guestOrigin !== null,
      'Links given to guests',
    ),
  ]
}

export async function loadSettingsView(
  services: AppServices,
): Promise<SettingsView> {
  const values = await getSettings(services.db, ALL_KEYS)
  const rules = values['checkin.house_rules']
  return {
    groups: SETTING_GROUPS.map((group) => ({
      id: group.id,
      title: group.title,
      intro: group.intro,
      fields: EDITABLE_KEYS.filter(
        (key) => FIELD_SPECS[key].group === group.id,
      ).map((key): SettingFieldView => {
        const spec = FIELD_SPECS[key]
        return {
          key,
          label: spec.label,
          hint: spec.hint ?? null,
          input: spec.input,
          unit: spec.unit ?? null,
          value: toFormValue(key, values[key]),
        }
      }),
    })),
    houseRules: {
      version: rules?.version ?? null,
      en: rules?.text.en ?? '',
      bg: rules?.text.bg ?? '',
      highlights: rules?.highlights ?? [],
      limits: {
        rules: MAX_RULE_HIGHLIGHTS,
        title: MAX_RULE_TITLE,
        detail: MAX_RULE_DETAIL,
      },
    },
    connections: connectionsOf(services),
  }
}

export type SaveSettingsOutcome =
  | {
      readonly ok: true
      readonly changed: number
      /** The sent keys as now stored, as the form shows them: the page checks its next save against these. */
      readonly values: FormValues
    }
  | {
      readonly ok: false
      /** Key to the schema's messages (where it went wrong, never the value). */
      readonly errors: Readonly<Record<string, string>>
    }
  | {
      readonly ok: false
      /** A key of the form was saved again since the page loaded it: nothing was written. */
      readonly kind: typeof CHANGED_ELSEWHERE
      readonly errors: Readonly<Record<string, string>>
    }

/** Serialises settings form saves, so the check of what the page loaded and the writes are one step. */
const SETTINGS_SAVE_LOCK = 'settings_form_save'

type FormValues = Readonly<Record<string, FormValue>>

/**
 * A key the form sent that is not an editable one is refused whole: the form never produces it. `loaded` is what the
 * page showed when it loaded (the form's values as strings and booleans): when any sent key no longer has that value
 * the save is refused whole, so a stale tab cannot put old values back over a newer save. A page from before this
 * check sends no `loaded`, and is saved as before (a deploy can land while the owner has the page open).
 */
export async function saveSettings(
  services: AppServices,
  values: FormValues,
  loaded?: FormValues,
): Promise<SaveSettingsOutcome> {
  const entries = Object.entries(values)
  const unknown = entries.filter(([key]) => !isEditableKey(key))
  if (unknown.length > 0) {
    return {
      ok: false,
      errors: Object.fromEntries(
        unknown.map(([key]) => [key, 'This setting cannot be changed here.']),
      ),
    }
  }
  try {
    return await services.db.transaction((tx) =>
      saveFormKeys(tx, entries, loaded),
    )
  } catch (error) {
    if (error instanceof RollBack) return { ok: false, errors: error.errors }
    throw error
  }
}

async function saveFormKeys(
  tx: SettingsDb,
  entries: readonly (readonly [string, FormValue])[],
  loaded: FormValues | undefined,
): Promise<SaveSettingsOutcome> {
  await lockNamedXact(tx, SETTINGS_SAVE_LOCK)
  const keys = entries.map(([key]) => key).filter(isEditableKey)
  const current = await getSettings(tx, keys)
  const isStale = keys.some(
    (key) =>
      loaded?.[key] !== undefined &&
      toFormValue(key, current[key]) !== loaded[key],
  )
  if (isStale) return { ok: false, kind: CHANGED_ELSEWHERE, errors: {} }
  const changed = entries
    .flatMap(([key, raw]) =>
      isEditableKey(key) ? [{ key, value: fromFormValue(key, raw) }] : [],
    )
    .filter(
      ({ key, value }) =>
        JSON.stringify(current[key]) !== JSON.stringify(value) &&
        !(current[key] === null && value === null),
    )
  // Every changed key goes through setSetting's own checks in this one transaction; one refusal rolls all back.
  const errors: Record<string, string> = {}
  for (const { key, value } of changed) {
    const result = await setSetting(tx, key, value, 'owner')
    if (!result.ok) {
      errors[key] =
        result.error.kind === 'invalid'
          ? result.error.issues.join('; ')
          : 'This setting cannot be changed here.'
    }
  }
  if (Object.keys(errors).length > 0) throw new RollBack(errors)
  const stored = await getSettings(tx, keys)
  return {
    ok: true,
    changed: changed.length,
    values: Object.fromEntries(
      keys.map((key) => [key, toFormValue(key, stored[key])]),
    ),
  }
}

class RollBack extends Error {
  constructor(readonly errors: Readonly<Record<string, string>>) {
    super('settings form refused')
  }
}

/**
 * A save that went through answers the rules as stored (titles and details tidied), which the page records with the
 * version, not what was typed.
 */
export type SaveHouseRulesOutcome =
  | ({
      readonly ok: true
      readonly version: number
      readonly changed: boolean
    } & Pick<HouseRulesView, 'en' | 'bg' | 'highlights'>)
  | { readonly ok: false; readonly message: string }
  | {
      readonly ok: false
      readonly kind: typeof CHANGED_ELSEWHERE
      readonly message: string
    }

export type { RuleHighlight }

export interface HouseRulesInput {
  readonly en: string
  readonly bg: string
  readonly highlights: readonly RuleHighlight[]
  /**
   * The version the page loaded (null: none saved yet). Missing means no check: a page from before this check sends
   * none, and a deploy can land while the owner has the page open.
   */
  readonly expectedVersion?: number | null
}

/** Titles and details without the spaces around them, as they will be stored. */
function tidy(rule: RuleHighlight): RuleHighlight {
  return {
    sign: rule.sign,
    kind: rule.kind,
    title: { en: rule.title.en.trim(), bg: rule.title.bg.trim() },
    detail: { en: rule.detail.en.trim(), bg: rule.detail.bg.trim() },
  }
}

function isSameRule(a: RuleHighlight, b: RuleHighlight): boolean {
  return (
    a.sign === b.sign &&
    a.kind === b.kind &&
    a.title.en === b.title.en &&
    a.title.bg === b.title.bg &&
    a.detail.en === b.detail.en &&
    a.detail.bg === b.detail.bg
  )
}

function isSameList(
  a: readonly RuleHighlight[],
  b: readonly RuleHighlight[],
): boolean {
  return a.length === b.length && a.every((rule, i) => isSameRule(rule, b[i]))
}

export async function saveHouseRulesFromAdmin(
  services: AppServices,
  input: HouseRulesInput,
): Promise<SaveHouseRulesOutcome> {
  const text = { en: input.en, bg: input.bg }
  const highlights = input.highlights.map(tidy)
  const current = (await getSettings(services.db, ['checkin.house_rules']))[
    'checkin.house_rules'
  ]
  if (
    current?.text.en === text.en &&
    current.text.bg === text.bg &&
    isSameList(current.highlights, highlights)
  ) {
    return {
      ok: true,
      version: current.version,
      changed: false,
      en: current.text.en,
      bg: current.text.bg,
      highlights: current.highlights,
    }
  }
  if (highlights.some((rule) => rule.title.en === '' || rule.title.bg === '')) {
    return {
      ok: false,
      message: 'Give every highlighted rule a title in both languages.',
    }
  }
  const saved = await saveHouseRules(
    services.db,
    { text, highlights },
    'owner',
    { expectedVersion: input.expectedVersion },
  )
  if (!saved.ok) {
    return saved.error.kind === 'changed_elsewhere'
      ? {
          ok: false,
          kind: CHANGED_ELSEWHERE,
          message: CHANGED_ELSEWHERE_MESSAGE,
        }
      : { ok: false, message: 'Write the rules in both languages.' }
  }
  return {
    ok: true,
    version: saved.value.version,
    changed: true,
    ...text,
    highlights,
  }
}
