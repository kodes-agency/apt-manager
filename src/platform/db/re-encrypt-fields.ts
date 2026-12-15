// Re-encryption after a data-key rotation (`pnpm data:re-encrypt`, scripts/re-encrypt.ts). Every stored value names
// the key that encrypted it, so an old key stays needed until no value names it. This rewrites each value that names
// another key under the current one, and moves the plaintext problem texts written before those were encrypted into
// their encrypted columns. Then the old key can be retired (docs/runbook.md, "A data key leaked").
//
// - Bounded: one batch of rows per transaction, the rows locked while they are rewritten, so the app keeps running.
// - Idempotent: a value that already names the current key is not touched, so a second run rewrites nothing.
// - Counts only: nothing it reads or writes is returned or logged, so it cannot leak a value.
// - A value that cannot be decrypted is left as it is and counted; the caller reports it and fails.
//
// The re-encryption is plain decrypt-then-encrypt at the same table, column and row id, so it needs no schema per
// column, and it is plumbing over every module's encrypted columns rather than a rule of any one module, so it lives
// here with raw SQL (like reset-database). `updated_at` is left alone: the value did not change, only its key.
import { sql } from 'drizzle-orm'
import { FieldDecryptionError } from '#/platform/crypto/field-encryption'
import type {
  FieldCipher,
  FieldLocation,
} from '#/platform/crypto/field-encryption'
import type { AppDb } from './client'

/** A column that holds `<key id>.<iv>.<ciphertext>` values, and the column that is the row id bound into each. */
export interface EncryptedField {
  readonly table: string
  readonly idColumn: string
  readonly column: string
}

/** Every encrypted column (a DB test holds this list to the `*_enc` columns of the database). */
export const ENCRYPTED_FIELDS: readonly EncryptedField[] = [
  { table: 'access_grant', idColumn: 'id', column: 'pin_enc' },
  { table: 'access_point', idColumn: 'id', column: 'static_code_enc' },
  { table: 'apartment', idColumn: 'id', column: 'wifi_enc' },
  { table: 'guest', idColumn: 'id', column: 'identity_enc' },
  { table: 'guest_link', idColumn: 'id', column: 'url_enc' },
  { table: 'integration_state', idColumn: 'key', column: 'value_enc' },
  { table: 'problem_report', idColumn: 'id', column: 'message_enc' },
  { table: 'problem_report', idColumn: 'id', column: 'owner_note_enc' },
  { table: 'stay', idColumn: 'id', column: 'lead_name_enc' },
]

/** Problem-report texts written before they were encrypted: the plaintext column and its encrypted one. */
const PLAINTEXT_PROBLEM_COLUMNS = [
  { plain: 'message', encrypted: 'message_enc' },
  { plain: 'owner_note', encrypted: 'owner_note_enc' },
] as const

export const DEFAULT_BATCH_SIZE = 200

export interface ReEncryptDeps {
  readonly db: AppDb
  /** A cipher over every key that still has values, with the new key current. */
  readonly cipher: FieldCipher
  /** The cipher's current key id: values that name it are left alone. */
  readonly currentKeyId: string
  readonly batchSize?: number
}

export interface FieldCount {
  /** `table.column`. */
  readonly field: string
  readonly rewritten: number
  readonly unreadable: number
}

export interface ReEncryptReport {
  /** Plaintext problem texts moved into their encrypted column. */
  readonly plaintextMoved: number
  readonly fields: readonly FieldCount[]
  /** After the run: how many stored values name each key id. */
  readonly valuesByKey: Readonly<Record<string, number>>
  /** After the run: problem reports that still hold a plaintext text or note. */
  readonly plaintextLeft: number
}

const id = sql.identifier

interface BatchResult {
  readonly lastId: string | null
  readonly rewritten: number
  readonly unreadable: number
}

function reEncrypt(
  cipher: FieldCipher,
  where: FieldLocation,
  stored: string,
): string | null {
  try {
    return cipher.encrypt(where, cipher.decrypt(where, stored))
  } catch (error: unknown) {
    // Only "this value cannot be read" is counted; anything else (a bug, a bad key ring) stops the run.
    if (error instanceof FieldDecryptionError) return null
    throw error
  }
}

/** One batch of values that name another key, in id order after `afterId`, rewritten in one transaction. */
async function reEncryptBatch(
  deps: ReEncryptDeps,
  field: EncryptedField,
  afterId: string,
  limit: number,
): Promise<BatchResult> {
  const { table, idColumn, column } = field
  return deps.db.transaction(async (tx) => {
    const found = await tx.execute(sql`
      select ${id(idColumn)} as row_id, ${id(column)} as stored from ${id(table)}
      where ${id(column)} is not null and ${id(column)} not like ${`${deps.currentKeyId}.%`}
        and ${id(idColumn)} > ${afterId}
      order by ${id(idColumn)} limit ${limit} for update`)
    let rewritten = 0
    let unreadable = 0
    for (const row of found.rows) {
      const rowId = String(row.row_id)
      const next = reEncrypt(
        deps.cipher,
        { table, column, rowId },
        String(row.stored),
      )
      if (next === null) {
        unreadable += 1
        continue
      }
      await tx.execute(
        sql`update ${id(table)} set ${id(column)} = ${next} where ${id(idColumn)} = ${rowId}`,
      )
      rewritten += 1
    }
    const last = found.rows.at(-1)
    return {
      lastId: found.rows.length < limit ? null : String(last?.row_id),
      rewritten,
      unreadable,
    }
  })
}

async function reEncryptField(
  deps: ReEncryptDeps,
  field: EncryptedField,
): Promise<FieldCount> {
  const limit = deps.batchSize ?? DEFAULT_BATCH_SIZE
  let afterId: string | null = ''
  let rewritten = 0
  let unreadable = 0
  while (afterId !== null) {
    const batch: BatchResult = await reEncryptBatch(deps, field, afterId, limit)
    rewritten += batch.rewritten
    unreadable += batch.unreadable
    afterId = batch.lastId
  }
  return { field: `${field.table}.${field.column}`, rewritten, unreadable }
}

/** The new values of one old report: each plaintext column that has no encrypted value yet moves into it. */
function movedTexts(
  cipher: FieldCipher,
  row: Readonly<Record<string, unknown>>,
): Record<string, string | null> {
  const rowId = String(row.id)
  const set: Record<string, string | null> = {}
  for (const { plain, encrypted } of PLAINTEXT_PROBLEM_COLUMNS) {
    const text = row[plain]
    if (typeof text !== 'string' || row[encrypted] !== null) continue
    const where = { table: 'problem_report', column: encrypted, rowId }
    set[encrypted] = cipher.encrypt(where, text)
    set[plain] = null
  }
  return set
}

/** One batch of old reports whose text or note is still plaintext, encrypted in one transaction. */
async function movePlaintextBatch(
  deps: ReEncryptDeps,
  limit: number,
): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const found = await tx.execute(sql`
      select id, message, message_enc, owner_note, owner_note_enc from problem_report
      where (message is not null and message_enc is null)
        or (owner_note is not null and owner_note_enc is null)
      order by id limit ${limit} for update`)
    for (const row of found.rows) {
      const set = movedTexts(deps.cipher, row)
      const assignments = sql.join(
        Object.entries(set).map(([name, value]) => sql`${id(name)} = ${value}`),
        sql`, `,
      )
      await tx.execute(
        sql`update problem_report set ${assignments} where id = ${String(row.id)}`,
      )
    }
    return found.rows.length
  })
}

async function movePlaintextProblemTexts(deps: ReEncryptDeps): Promise<number> {
  const limit = deps.batchSize ?? DEFAULT_BATCH_SIZE
  let moved = 0
  // Each moved row leaves the selection, so the next batch starts from the top again; a short batch is the last.
  for (;;) {
    const count = await movePlaintextBatch(deps, limit)
    moved += count
    if (count < limit) return moved
  }
}

/** Counted under this name: a value that does not start with a key id, whatever it holds. */
const MALFORMED_GROUP = 'malformed'

async function countValuesByKey(
  db: AppDb,
): Promise<Readonly<Record<string, number>>> {
  const byKey: Record<string, number> = {}
  for (const { table, column } of ENCRYPTED_FIELDS) {
    // Only a key id is ever reported: a value that is not ciphertext (plain text written by a bug, say) would
    // otherwise print its own text up to the first dot.
    const found = await db.execute(sql`
      select case when ${id(column)} ~ '^v[1-9][0-9]*[.]' then split_part(${id(column)}, '.', 1)
        else ${MALFORMED_GROUP} end as key_id, count(*)::int as n from ${id(table)}
      where ${id(column)} is not null group by 1`)
    for (const row of found.rows) {
      const keyId = String(row.key_id)
      byKey[keyId] = (byKey[keyId] ?? 0) + Number(row.n)
    }
  }
  return byKey
}

async function countPlaintextLeft(db: AppDb): Promise<number> {
  const found = await db.execute(sql`
    select count(*)::int as n from problem_report where message is not null or owner_note is not null`)
  return Number(found.rows.at(0)?.n ?? 0)
}

/** Moves the plaintext problem texts, then rewrites every value that names another key under the current one. */
export async function reEncryptFields(
  deps: ReEncryptDeps,
): Promise<ReEncryptReport> {
  const plaintextMoved = await movePlaintextProblemTexts(deps)
  const fields: FieldCount[] = []
  for (const field of ENCRYPTED_FIELDS) {
    fields.push(await reEncryptField(deps, field))
  }
  return {
    plaintextMoved,
    fields,
    valuesByKey: await countValuesByKey(deps.db),
    plaintextLeft: await countPlaintextLeft(deps.db),
  }
}
