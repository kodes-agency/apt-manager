// Rewrites every encrypted value under the current data key, and encrypts the problem-report texts stored in plaintext
// before they were encrypted: `pnpm data:re-encrypt --yes`. Run it after a key rotation (DATA_KEY_CURRENT set to the
// new key and deployed), so that no value names the old key any more. The work is in src/platform/db/re-encrypt-fields.ts.
//
//   DATABASE_URL=... DATA_KEY_V1=... DATA_KEY_V2=... DATA_KEY_CURRENT=v2 pnpm data:re-encrypt --yes
//
// For Railway, run it with the environment's variables (`railway run`), with DATABASE_URL set to the Postgres service's
// public URL with ?sslmode=no-verify. It needs every key that still has values. It works in small batches, one
// transaction each, while the app runs, and is safe to run again: a value that already names the current key is left
// alone. Without --yes nothing is changed. It prints counts only, never a value. A value that cannot be decrypted is
// left as it is, counted, and makes the run end with a failure.
import { config } from 'dotenv'
import { drizzle } from 'drizzle-orm/node-postgres'
import { z } from 'zod'
import { reEncryptFields } from '#/platform/db/re-encrypt-fields'
import type { ReEncryptReport } from '#/platform/db/re-encrypt-fields'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import { createPool } from '#/platform/db/client'
import { scriptDatabaseUrl } from '#/platform/env'

const CONFIRM_FLAG = '--yes'

function summary(
  report: ReEncryptReport,
  keysInUse: readonly string[],
): string {
  const keys = Object.entries(report.valuesByKey)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([keyId, n]) => `${keysInUse.includes(keyId) ? keyId : 'malformed'} ${n}`,
    )
  return [
    `Plaintext problem texts encrypted: ${report.plaintextMoved}`,
    ...report.fields.map(
      (f) => `${f.field}: ${f.rewritten} rewritten, ${f.unreadable} unreadable`,
    ),
    `Values by key now: ${keys.length === 0 ? 'none' : keys.join(', ')}`,
    `Plaintext problem texts left: ${report.plaintextLeft}`,
  ].join('\n')
}

async function main(): Promise<void> {
  if (!process.argv.slice(2).includes(CONFIRM_FLAG)) {
    throw new Error(
      `This rewrites every encrypted value. Run it again with ${CONFIRM_FLAG} to go ahead.`,
    )
  }
  config({ path: ['.env.local', '.env'], quiet: true })
  const url = scriptDatabaseUrl(process.env.DATABASE_URL)
  const dataKeyV1 = z.string().parse(process.env.DATA_KEY_V1, {
    error: () => 'Set DATA_KEY_V1 and every other key that still has values',
  })
  const ring = keyRingFromEnv({ ...process.env, DATA_KEY_V1: dataKeyV1 })
  const pool = createPool(url)
  try {
    process.stdout.write(
      `Re-encrypting on ${new URL(url).host} under ${ring.current}\n`,
    )
    const report = await reEncryptFields({
      db: drizzle(pool),
      cipher: createFieldCipher(ring),
      currentKeyId: ring.current,
    })
    process.stdout.write(`${summary(report, Object.keys(ring.keys))}\n`)
    if (report.fields.some((f) => f.unreadable > 0)) {
      throw new Error(
        'some values could not be decrypted (a missing key, or a damaged value); they were left as they are',
      )
    }
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`Re-encryption not complete: ${message}\n`)
  process.exitCode = 1
})
