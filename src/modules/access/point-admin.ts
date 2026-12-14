// The owner's access point screens: list, create and edit (decision noted in the data model: access points are not
// seeded, the owner makes them in Settings). The static (lockbox) code is encrypted with the row id as the AAD, like
// every secret column. Each change writes `access_point_changed` with the field names only, in the same transaction.
import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { recordAudit } from '#/modules/audit/index.server'
import type { AuditDetails } from '#/modules/audit'
import {
  decryptJson,
  encryptJson,
  FieldDecryptionError,
} from '#/platform/crypto/field-encryption'
import type {
  FieldCipher,
  FieldLocation,
} from '#/platform/crypto/field-encryption'
import { readEnum } from '#/platform/db/read-enum'
import { logError } from '#/platform/log'
import { newId } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { parseAccessPointInput } from './model/point-input'
import type {
  AccessPointInput,
  AccessPointInstructions,
  AccessPointIssue,
} from './model/point-input'
import type { AccessPointLabel } from './model/label'
import type { AccessDb } from './repo'
import {
  ACCESS_POINT_KINDS,
  ACCESS_POINT_METHODS,
  ACCESS_POINT_ROLES,
  ACCESS_POINT_SHOW_FROM,
} from './model/code-lists'
import { accessPoint } from './schema'
import type {
  AccessPointKind,
  AccessPointMethod,
  AccessPointRole,
  AccessPointShowFrom,
} from './model/types'

const POINT_TABLE = 'access_point'
const FOREIGN_KEY_VIOLATION = '23503'
const staticCodeSchema = z.string().min(1)
const instructionsSchema = z.object({ en: z.string(), bg: z.string() })
const labelSchema = z.object({ en: z.string(), bg: z.string() })

type PointRow = typeof accessPoint.$inferSelect
type AuditedField = AuditDetails<'access_point_changed'>['fields'][number]

/** One access point as the settings screen shows it. The code itself is not in it: only whether there is one. */
export interface AccessPointAdminRecord {
  readonly id: string
  readonly apartmentId: string | null
  readonly name: string
  /** The name in both languages, when the owner gave a Bulgarian one. */
  readonly label: AccessPointLabel | null
  readonly kind: AccessPointKind
  readonly method: AccessPointMethod
  readonly providerDeviceId: string | null
  readonly hasStaticCode: boolean
  readonly instructions: AccessPointInstructions | null
  readonly role: AccessPointRole
  readonly showFrom: AccessPointShowFrom
  readonly active: boolean
  readonly sortOrder: number
  readonly guideId: string | null
}

export type SaveAccessPointError =
  | { readonly kind: 'invalid'; readonly issues: readonly AccessPointIssue[] }
  | { readonly kind: 'unknown_apartment' }
  | { readonly kind: 'unknown_guide' }
  | { readonly kind: 'not_found' }

function locationOf(id: string): FieldLocation {
  return { table: POINT_TABLE, column: 'static_code_enc', rowId: id }
}

function readCode(cipher: FieldCipher, row: PointRow): string | null {
  if (row.staticCodeEnc === null) return null
  try {
    return decryptJson(
      cipher,
      locationOf(row.id),
      staticCodeSchema,
      row.staticCodeEnc,
    )
  } catch (error) {
    if (!(error instanceof FieldDecryptionError)) throw error
    logError('access_static_code_unreadable', error, { accessPointId: row.id })
    return null
  }
}

function readInstructions(row: PointRow): AccessPointInstructions | null {
  const parsed = instructionsSchema.safeParse(row.instructions)
  return parsed.success ? parsed.data : null
}

function readLabel(row: PointRow): AccessPointLabel | null {
  const parsed = labelSchema.safeParse(row.label)
  return parsed.success ? parsed.data : null
}

function recordOf(row: PointRow): AccessPointAdminRecord {
  return {
    id: row.id,
    apartmentId: row.apartmentId,
    name: row.name,
    label: readLabel(row),
    kind: readEnum(ACCESS_POINT_KINDS, row.kind, 'access_point.kind'),
    method: readEnum(ACCESS_POINT_METHODS, row.method, 'access_point.method'),
    providerDeviceId: row.providerDeviceId,
    hasStaticCode: row.staticCodeEnc !== null,
    instructions: readInstructions(row),
    role: readEnum(ACCESS_POINT_ROLES, row.role, 'access_point.role'),
    showFrom: readEnum(
      ACCESS_POINT_SHOW_FROM,
      row.showFrom,
      'access_point.show_from',
    ),
    active: row.active,
    sortOrder: row.sortOrder,
    guideId: row.guideId,
  }
}

/** Every access point, inactive ones too, in display order. */
export async function listAccessPointRecords(
  db: AccessDb,
): Promise<readonly AccessPointAdminRecord[]> {
  const rows = await db
    .select()
    .from(accessPoint)
    .orderBy(asc(accessPoint.sortOrder), asc(accessPoint.id))
  return rows.map(recordOf)
}

/**
 * The stored static code in clear, for the owner's "show" button. Call it only through the `revealLockboxCode` flow,
 * which writes the `lockbox_code_revealed` audit row in the same transaction.
 */
export async function revealStaticCode(
  db: AccessDb,
  cipher: FieldCipher,
  id: string,
): Promise<string | null> {
  const row = (
    await db.select().from(accessPoint).where(eq(accessPoint.id, id))
  ).at(0)
  return row === undefined ? null : readCode(cipher, row)
}

function foreignKeyViolation(error: unknown): boolean {
  const cause =
    error instanceof Error && error.cause instanceof Error ? error.cause : error
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    cause.code === FOREIGN_KEY_VIOLATION
  )
}

/** Which reference a foreign key refusal is about: the guide (its constraint names `guide_id`) or the apartment. */
function unknownReference(error: unknown): SaveAccessPointError {
  const cause =
    error instanceof Error && error.cause instanceof Error ? error.cause : error
  const constraint =
    typeof cause === 'object' && cause !== null && 'constraint' in cause
      ? String(cause.constraint)
      : ''
  return constraint.includes('guide_id')
    ? { kind: 'unknown_guide' }
    : { kind: 'unknown_apartment' }
}

function columnsOf(input: AccessPointInput) {
  return {
    apartmentId: input.apartmentId,
    name: input.name,
    label: input.label,
    kind: input.kind,
    method: input.method,
    provider: input.method === 'provider_code' ? 'switchbot' : null,
    providerDeviceId: input.providerDeviceId,
    instructions: input.instructions,
    role: input.role,
    showFrom: input.showFrom,
    active: input.active,
    sortOrder: input.sortOrder,
    guideId: input.guideId,
  }
}

function encryptedCode(
  cipher: FieldCipher,
  id: string,
  code: string | null,
): string | null {
  return code === null
    ? null
    : encryptJson(cipher, locationOf(id), staticCodeSchema, code)
}

/** Creates an access point. The row id is made first, because the code's encryption is bound to it. */
export async function createAccessPoint(
  db: AccessDb,
  cipher: FieldCipher,
  value: unknown,
): Promise<Result<{ readonly id: string }, SaveAccessPointError>> {
  const parsed = parseAccessPointInput(value, { isNew: true })
  if (!parsed.ok) return err({ kind: 'invalid', issues: parsed.error })
  const input = parsed.value
  const id = newId()
  try {
    await db.transaction(async (tx) => {
      await tx.insert(accessPoint).values({
        id,
        ...columnsOf(input),
        staticCodeEnc: encryptedCode(cipher, id, input.staticCode ?? null),
      })
      await recordAudit(tx, {
        actor: 'owner',
        action: 'access_point_changed',
        subjectType: 'access_point',
        subjectId: id,
        details: { accessPointId: id, fields: createdFields(input) },
      })
    })
  } catch (error) {
    if (foreignKeyViolation(error)) return err(unknownReference(error))
    throw error
  }
  return ok({ id })
}

function createdFields(
  input: AccessPointInput,
): [AuditedField, ...AuditedField[]] {
  const optional: ReadonlyArray<readonly [AuditedField, boolean]> = [
    ['apartment_id', input.apartmentId !== null],
    ['provider', input.providerDeviceId !== null],
    ['provider_device_id', input.providerDeviceId !== null],
    ['static_code', Boolean(input.staticCode)],
    ['label', input.label !== null],
    ['instructions', input.instructions !== null],
    ['guide_id', input.guideId !== null],
  ]
  return [
    'name',
    'kind',
    'method',
    'role',
    'show_from',
    'active',
    'sort_order',
    ...optional.filter(([, isSet]) => isSet).map(([field]) => field),
  ]
}

function sameBilingual(
  a: AccessPointInstructions | AccessPointLabel | null,
  b: AccessPointInstructions | AccessPointLabel | null,
): boolean {
  return a === null || b === null ? a === b : a.en === b.en && a.bg === b.bg
}

/** The field names that differ between the stored row and the new values (the code is compared in clear). */
function changedFields(
  row: PointRow,
  input: AccessPointInput,
  oldCode: string | null,
): AuditedField[] {
  const next = columnsOf(input)
  const checks: ReadonlyArray<readonly [AuditedField, boolean]> = [
    ['apartment_id', row.apartmentId !== next.apartmentId],
    ['name', row.name !== next.name],
    ['label', !sameBilingual(readLabel(row), next.label)],
    ['kind', row.kind !== next.kind],
    ['method', row.method !== next.method],
    ['provider', row.provider !== next.provider],
    ['provider_device_id', row.providerDeviceId !== next.providerDeviceId],
    [
      'static_code',
      input.staticCode !== undefined && input.staticCode !== oldCode,
    ],
    ['instructions', !sameBilingual(readInstructions(row), next.instructions)],
    ['role', row.role !== next.role],
    ['show_from', row.showFrom !== next.showFrom],
    ['active', row.active !== next.active],
    ['sort_order', row.sortOrder !== next.sortOrder],
    ['guide_id', row.guideId !== next.guideId],
  ]
  return checks.filter(([, differs]) => differs).map(([field]) => field)
}

/** Saves an edit. Nothing changed: no write and no audit row. */
export async function updateAccessPoint(
  db: AccessDb,
  cipher: FieldCipher,
  id: string,
  value: unknown,
): Promise<Result<{ readonly changed: boolean }, SaveAccessPointError>> {
  const parsed = parseAccessPointInput(value, { isNew: false })
  if (!parsed.ok) return err({ kind: 'invalid', issues: parsed.error })
  const input = parsed.value
  try {
    return await db.transaction(async (tx) => {
      const row = (
        await tx
          .select()
          .from(accessPoint)
          .where(eq(accessPoint.id, id))
          .for('update')
      ).at(0)
      if (row === undefined) return err({ kind: 'not_found' } as const)
      const oldCode = readCode(cipher, row)
      if (
        input.method === 'static_code' &&
        input.staticCode === undefined &&
        oldCode === null
      ) {
        return err({
          kind: 'invalid',
          issues: [{ field: 'staticCode', message: 'Enter the code.' }],
        } as const)
      }
      const fields = changedFields(row, input, oldCode)
      const [first, ...rest] = fields
      if (fields.length === 0) return ok({ changed: false })
      const code = input.staticCode === undefined ? oldCode : input.staticCode
      await tx
        .update(accessPoint)
        .set({
          ...columnsOf(input),
          staticCodeEnc: encryptedCode(cipher, id, code),
        })
        .where(eq(accessPoint.id, id))
      await recordAudit(tx, {
        actor: 'owner',
        action: 'access_point_changed',
        subjectType: 'access_point',
        subjectId: id,
        details: { accessPointId: id, fields: [first, ...rest] },
      })
      return ok({ changed: true })
    })
  } catch (error) {
    if (foreignKeyViolation(error)) return err(unknownReference(error))
    throw error
  }
}
