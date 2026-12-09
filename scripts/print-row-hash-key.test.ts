// The owner's script that prints the ЕСТИ row-hash key derived from DATA_KEY_V1 (to pin ROW_HASH_KEY before V1 is
// ever retired): nothing secret without --yes, and with it the key on stdout and the warning on stderr only.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { describe, expect, test } from 'vitest'
import { derivedRowHashKey } from '#/platform/crypto/derive-key'

const run = promisify(execFile)
const DATA_KEY_V1 = 'ab'.repeat(32)

async function printScript(
  args: readonly string[],
  env: Readonly<Record<string, string>> = { DATA_KEY_V1 },
) {
  return run(
    'pnpm',
    ['exec', 'tsx', 'scripts/print-row-hash-key.ts', ...args],
    {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    },
  ).then(
    (output) => ({ code: 0, ...output }),
    (error: { code: number; stdout: string; stderr: string }) => error,
  )
}

describe('scripts/print-row-hash-key.ts', () => {
  test('without --yes it prints no key and fails', async () => {
    const result = await printScript([])
    const derived = derivedRowHashKey(DATA_KEY_V1).toString('hex')
    expect(result.code).not.toBe(0)
    expect(result.stdout).toBe('')
    expect(result.stderr).toMatch(/--yes/)
    expect(result.stderr).not.toContain(derived)
  }, 20_000)

  test('with --yes it prints the derived key alone on stdout and warns on stderr that it is secret', async () => {
    const result = await printScript(['--yes'])
    expect(result.code).toBe(0)
    expect(result.stdout).toBe(
      `${derivedRowHashKey(DATA_KEY_V1).toString('hex')}\n`,
    )
    expect(result.stderr).toMatch(/secret/i)
  }, 20_000)

  test('refuses a missing or malformed DATA_KEY_V1 without echoing it', async () => {
    const missing = await printScript(['--yes'], {})
    const malformed = await printScript(['--yes'], {
      DATA_KEY_V1: 'zz'.repeat(32),
    })
    expect(missing.code).not.toBe(0)
    expect(malformed.code).not.toBe(0)
    expect(malformed.stderr).toMatch(/DATA_KEY_V1/)
    expect(malformed.stderr).not.toContain('zzzz')
    expect(malformed.stdout).toBe('')
  }, 20_000)
})
