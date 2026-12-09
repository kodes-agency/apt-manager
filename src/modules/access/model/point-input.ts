// What the owner types when creating or editing an access point, checked in one place. Pure: the repo stores the
// result, and the form shows each issue next to its field. The static (lockbox) code is a secret: it is never in an
// issue message, only the field name.
import { z } from 'zod'
import { ROW_ID_PATTERN } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { DEVICE_ID_PATTERN } from '../provider'
import {
  ACCESS_POINT_KINDS,
  ACCESS_POINT_METHODS,
  ACCESS_POINT_ROLES,
  ACCESS_POINT_SHOW_FROM,
} from './code-lists'
import { labelOf } from './label'
import type { AccessPointLabel } from './label'

const MAX_NAME = 80
const MAX_STATIC_CODE = 40
const MAX_INSTRUCTIONS = 4_000
const MAX_SORT_ORDER = 1_000

/** `undefined` keeps the stored code, `null` clears it, a string sets it. */
const staticCodeField = z
  .string()
  .trim()
  .min(1)
  .max(MAX_STATIC_CODE)
  .nullable()
  .optional()

const rawSchema = z.strictObject({
  apartmentId: z.string().regex(ROW_ID_PATTERN).nullable(),
  name: z.string().trim().min(1).max(MAX_NAME),
  // The name on Bulgarian pages; left out or empty = the name above on both.
  nameBg: z.string().trim().max(MAX_NAME).optional(),
  kind: z.enum(ACCESS_POINT_KINDS),
  method: z.enum(ACCESS_POINT_METHODS),
  providerDeviceId: z.string().trim().nullable(),
  staticCode: staticCodeField,
  instructions: z
    .strictObject({
      en: z.string().max(MAX_INSTRUCTIONS),
      bg: z.string().max(MAX_INSTRUCTIONS),
    })
    .nullable(),
  role: z.enum(ACCESS_POINT_ROLES),
  showFrom: z.enum(ACCESS_POINT_SHOW_FROM),
  active: z.boolean(),
  sortOrder: z.number().int().min(0).max(MAX_SORT_ORDER),
  // The guide that explains this way in (phase 2); left out = none.
  guideId: z.string().regex(ROW_ID_PATTERN).nullable().optional(),
})

/** The guest-facing text of an access point, in both languages. */
export interface AccessPointInstructions {
  readonly en: string
  readonly bg: string
}

/** A checked access point as the repo stores it. Fields that do not belong to the method are already emptied. */
export interface AccessPointInput {
  readonly apartmentId: string | null
  readonly name: string
  /** The guest-facing name in both languages, or null when there is no Bulgarian name. */
  readonly label: AccessPointLabel | null
  readonly kind: (typeof ACCESS_POINT_KINDS)[number]
  readonly method: (typeof ACCESS_POINT_METHODS)[number]
  /** Set only for `provider_code`. */
  readonly providerDeviceId: string | null
  /** `undefined`: keep what is stored (update only). `null`: no code. */
  readonly staticCode: string | null | undefined
  readonly instructions: AccessPointInstructions | null
  readonly role: (typeof ACCESS_POINT_ROLES)[number]
  readonly showFrom: (typeof ACCESS_POINT_SHOW_FROM)[number]
  readonly active: boolean
  readonly sortOrder: number
  /** The guide that explains this way in, or null. */
  readonly guideId: string | null
}

/** Which form field an issue belongs to, and what is wrong (never the value). */
export interface AccessPointIssue {
  readonly field: string
  readonly message: string
}

const issue = (field: string, message: string): AccessPointIssue => ({
  field,
  message,
})

type Raw = z.output<typeof rawSchema>

function instructionsOf(
  raw: Raw,
): Result<AccessPointInstructions | null, AccessPointIssue> {
  const { instructions } = raw
  const en = instructions?.en.trim() ?? ''
  const bg = instructions?.bg.trim() ?? ''
  if (en === '' && bg === '') {
    return raw.method === 'instructions'
      ? err(issue('instructions', 'Write the instructions in both languages.'))
      : ok(null)
  }
  if (en === '' || bg === '') {
    return err(
      issue('instructions', 'Write the instructions in both languages.'),
    )
  }
  return ok({ en, bg })
}

function methodIssues(raw: Raw, isNew: boolean): readonly AccessPointIssue[] {
  if (raw.method === 'provider_code') {
    const id = raw.providerDeviceId ?? ''
    return DEVICE_ID_PATTERN.test(id)
      ? []
      : [
          issue(
            'providerDeviceId',
            'Use the keypad id from SwitchBot: 12 capital letters and digits (0-9, A-F).',
          ),
        ]
  }
  if (raw.method === 'static_code' && isNew && !raw.staticCode) {
    return [issue('staticCode', 'Enter the code.')]
  }
  return []
}

/**
 * Checks the form values. `isNew` matters for the static code only: a new static-code point needs one, while an
 * edit may leave it out to keep the stored one.
 */
export function parseAccessPointInput(
  value: unknown,
  options: { readonly isNew: boolean },
): Result<AccessPointInput, readonly AccessPointIssue[]> {
  const parsed = rawSchema.safeParse(value)
  if (!parsed.success) {
    return err(
      parsed.error.issues.map((i) =>
        issue(String(i.path[0] ?? 'form'), 'This value is not valid.'),
      ),
    )
  }
  const raw = parsed.data
  const instructions = instructionsOf(raw)
  const issues = [
    ...methodIssues(raw, options.isNew),
    ...(instructions.ok ? [] : [instructions.error]),
  ]
  if (!instructions.ok || issues.length > 0) return err(issues)
  const isProvider = raw.method === 'provider_code'
  const isStatic = raw.method === 'static_code'
  return ok({
    apartmentId: raw.apartmentId,
    name: raw.name,
    label: labelOf(raw.name, raw.nameBg),
    kind: raw.kind,
    method: raw.method,
    providerDeviceId: isProvider ? (raw.providerDeviceId ?? null) : null,
    // A method without a code drops the stored one.
    staticCode: isStatic ? raw.staticCode : null,
    instructions: instructions.value,
    role: raw.role,
    showFrom: raw.showFrom,
    active: raw.active,
    sortOrder: raw.sortOrder,
    guideId: raw.guideId ?? null,
  })
}
