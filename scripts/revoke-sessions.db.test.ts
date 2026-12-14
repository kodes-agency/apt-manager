// The break-glass script end to end: without --yes it deletes nothing; with it every owner session is gone and only a
// count is printed (no token, no address).
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { count } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import * as authSchema from '#/platform/db/auth-schema'

const run = promisify(execFile)
const db = drizzle(inject('databaseUrl'), { schema: authSchema })
const OWNER_ID = 'owner-for-revoke-test'
const TOKEN = `secret-session-token-${randomUUID()}`

/** A database on the internet without an sslmode: never reached, the script refuses it first. */
const PLAIN_PUBLIC_URL =
  'postgres://owner:made-up-password@db.example.test:5432/app'

async function revokeScript(
  args: readonly string[],
  databaseUrl = inject('databaseUrl'),
) {
  return run('pnpm', ['exec', 'tsx', 'scripts/revoke-sessions.ts', ...args], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      DATABASE_URL: databaseUrl,
    },
  }).then(
    (output) => ({ code: 0, ...output }),
    (error: { code: number; stdout: string; stderr: string }) => error,
  )
}

async function sessionCount(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(authSchema.session)
  return row.n
}

beforeEach(async () => {
  await db.delete(authSchema.user)
  await db
    .insert(authSchema.user)
    .values({ id: OWNER_ID, name: 'Owner', email: 'owner@example.test' })
  const expiresAt = new Date(Date.now() + 86_400_000)
  await db.insert(authSchema.session).values([
    { id: 's1', token: TOKEN, userId: OWNER_ID, expiresAt },
    { id: 's2', token: `${TOKEN}-2`, userId: OWNER_ID, expiresAt },
  ])
})

afterAll(async () => {
  await db.delete(authSchema.user)
  await db.$client.end()
})

describe('scripts/revoke-sessions.ts', () => {
  test('refuses to run without --yes and deletes nothing', async () => {
    const result = await revokeScript([])
    expect(result.code).toBe(1)
    expect(result.stderr).toMatch(/--yes/)
    expect(await sessionCount()).toBe(2)
  })

  test('refuses a database on the internet without TLS, before connecting', async () => {
    const result = await revokeScript(['--yes'], PLAIN_PUBLIC_URL)
    expect(result.code).toBe(1)
    expect(result.stderr).toMatch(/sslmode/)
    expect(result.stdout + result.stderr).not.toContain('made-up-password')
    expect(await sessionCount()).toBe(2)
  })

  test('with --yes deletes every session and prints the count only', async () => {
    const result = await revokeScript(['--yes'])
    expect(result.code).toBe(0)
    expect(result.stdout).toBe('Revoked 2 sessions.\n')
    expect(result.stdout + result.stderr).not.toContain(TOKEN)
    expect(await sessionCount()).toBe(0)
  })
})
