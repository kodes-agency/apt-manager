// The owner set-up script end to end: one run creates the owner with the authenticator app on and writes the
// sign-in details to a file only, a second run is refused before writing anything.
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import * as authSchema from '#/platform/db/auth-schema'

const run = promisify(execFile)
const PUBLIC_ORIGIN = 'https://admin.example.test'
const OWNER_FILE = 'owner-login-admin.example.test.txt'
const RECOVERY_CODE = /^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/
const OWNER_ONLY_MODE = 0o600

const db = drizzle(inject('databaseUrl'), { schema: authSchema })
let directory = ''

async function createOwnerScript(email: string) {
  return run('pnpm', ['exec', 'tsx', 'scripts/create-owner.ts'], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      DATABASE_URL: inject('databaseUrl'),
      BEDS24_WEBHOOK_SECRET: 'w'.repeat(64),
      BETTER_AUTH_SECRET: 's'.repeat(64),
      BETTER_AUTH_URL: PUBLIC_ORIGIN,
      DATA_KEY_V1: 'd'.repeat(64),
      OWNER_EMAIL: email,
      OWNER_LOGIN_DIR: directory,
    },
  }).then(
    (output) => ({ code: 0, ...output }),
    (error: { code: number; stdout: string; stderr: string }) => error,
  )
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'owner-login-'))
  await db.delete(authSchema.user)
})

afterAll(async () => {
  await rm(directory, { recursive: true, force: true })
  await db.delete(authSchema.user)
  await db.$client.end()
})

describe('pnpm owner:create', () => {
  test('creates the owner with the authenticator app on and keeps the secrets off the screen', async () => {
    const result = await createOwnerScript('owner@example.test')
    expect(result.code).toBe(0)

    const file = join(directory, OWNER_FILE)
    const text = await readFile(file, 'utf8')
    expect((await stat(file)).mode & 0o777).toBe(OWNER_ONLY_MODE)
    const password = /^Password: (.+)$/m.exec(text)?.[1] ?? ''
    const setupKey =
      /^Authenticator app setup key: (.+)$/m.exec(text)?.[1] ?? ''
    const recoveryCodes = text
      .split('\n')
      .filter((line) => RECOVERY_CODE.test(line))
    expect(password.length).toBeGreaterThanOrEqual(24)
    expect(setupKey).toMatch(/^[A-Z2-7]+$/)
    expect(recoveryCodes).toHaveLength(10)
    for (const secret of [password, setupKey, ...recoveryCodes]) {
      expect(result.stdout + result.stderr).not.toContain(secret)
    }

    const owners = await db.select().from(authSchema.user)
    expect(owners).toHaveLength(1)
    expect(owners[0].twoFactorEnabled).toBe(true)
    expect(await db.select().from(authSchema.session)).toHaveLength(0)
  })

  test('a second run is refused and writes no file', async () => {
    await rm(join(directory, OWNER_FILE))
    const result = await createOwnerScript('second@example.test')
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Sign-up is closed.')
    expect(await readdir(directory)).toEqual([])
    expect(await db.select().from(authSchema.user)).toHaveLength(1)
  })
})
