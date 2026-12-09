// The re-encrypt script end to end: without --yes it changes nothing; with it a v1 value and an old plaintext problem
// text end up under v2, and only counts are printed (no value, no key). The work itself is tested in
// src/platform/db/re-encrypt-fields.db.test.ts.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import { getProblemReport } from '#/modules/problems/index.server'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { newId } from '#/shared/ids'

const run = promisify(execFile)
const db = drizzle(inject('databaseUrl'))
const V1_HEX = '11'.repeat(32)
const V2_HEX = '22'.repeat(32)
const v1 = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.from(V1_HEX, 'hex') },
})
/** Reads v2 values only: what is left once v1 is retired. */
const v2Only = createFieldCipher({
  current: 'v2',
  keys: { v2: Buffer.from(V2_HEX, 'hex') },
})
const STATE_KEY = 'test.re_encrypt_script'
const SECRET = 'made-up-secret-value'
const OLD_TEXT = 'Old plain text about the boiler'
/** Seeded by migration 0005. */
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
let reportId = ''

/** A database on the internet without an sslmode: never reached, the script refuses it first. */
const PLAIN_PUBLIC_URL =
  'postgres://owner:made-up-password@db.example.test:5432/app'

async function reEncryptScript(
  args: readonly string[],
  databaseUrl = inject('databaseUrl'),
) {
  return run('pnpm', ['exec', 'tsx', 'scripts/re-encrypt.ts', ...args], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      DATABASE_URL: databaseUrl,
      DATA_KEY_V1: V1_HEX,
      DATA_KEY_V2: V2_HEX,
      DATA_KEY_CURRENT: 'v2',
    },
  }).then(
    (output) => ({ code: 0, ...output }),
    (error: { code: number; stdout: string; stderr: string }) => error,
  )
}

async function storedValues(): Promise<readonly string[]> {
  const result = await db.execute(sql`
    select value_enc as v from integration_state where key = ${STATE_KEY}
    union all select coalesce(message_enc, message) from problem_report`)
  return result.rows.map((row) => String(row.v))
}

beforeEach(async () => {
  await resetDatabase(db)
  const stored = v1.encrypt(
    { table: 'integration_state', column: 'value_enc', rowId: STATE_KEY },
    SECRET,
  )
  await db.execute(sql`
    insert into integration_state (key, value_enc) values (${STATE_KEY}, ${stored})`)
  const stayId = newId()
  await db.execute(sql`
    insert into stay (id, beds24_booking_id, beds24_room_id, apartment_id, status, beds24_status, channel,
      arrival_on, departure_on, beds24_modified_at, last_synced_at)
    values (${stayId}, 84900001, 761494, ${A10_ID}, 'confirmed', 'confirmed', 'airbnb',
      '2027-01-10', '2027-01-12', now(), now())`)
  reportId = newId()
  await db.execute(sql`
    insert into problem_report (id, stay_id, client_id, category, message, status)
    values (${reportId}, ${stayId}, ${crypto.randomUUID()}, 'wifi', ${OLD_TEXT}, 'open')`)
})

afterAll(async () => {
  await resetDatabase(db)
  await db.$client.end()
})

describe('scripts/re-encrypt.ts', () => {
  test('refuses to run without --yes and changes nothing', async () => {
    const before = await storedValues()
    const result = await reEncryptScript([])
    expect(result.code).toBe(1)
    expect(result.stderr).toMatch(/--yes/)
    expect(await storedValues()).toEqual(before)
  })

  test('refuses a database on the internet without TLS, before connecting, and changes nothing', async () => {
    const before = await storedValues()
    const result = await reEncryptScript(['--yes'], PLAIN_PUBLIC_URL)
    expect(result.code).toBe(1)
    expect(result.stderr).toMatch(/sslmode/)
    expect(result.stdout + result.stderr).not.toContain('made-up-password')
    expect(await storedValues()).toEqual(before)
  })

  test('with --yes moves everything under v2 and prints counts only', async () => {
    const result = await reEncryptScript(['--yes'])
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Plaintext problem texts encrypted: 1')
    expect(result.stdout).toContain(
      'integration_state.value_enc: 1 rewritten, 0 unreadable',
    )
    expect(result.stdout).toContain('Values by key now: v2 2')
    expect(result.stdout).toContain('Plaintext problem texts left: 0')
    const output = result.stdout + result.stderr
    for (const secret of [SECRET, OLD_TEXT, V1_HEX, V2_HEX]) {
      expect(output).not.toContain(secret)
    }
    for (const value of await storedValues()) expect(value).toMatch(/^v2\./)
    // The app's own read of the old report works with v2 alone.
    expect((await getProblemReport(db, v2Only, reportId))?.message).toBe(
      OLD_TEXT,
    )
  })
})
