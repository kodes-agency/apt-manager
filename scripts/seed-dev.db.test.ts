// The local seed script end to end: it puts a stay and a working guest link into a local database and prints the
// link, and it refuses anything that is not a local database.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, describe, expect, inject, test } from 'vitest'
import { hashToken } from '#/platform/crypto/tokens'

const run = promisify(execFile)
const GUEST_ORIGIN = 'http://localhost:3000'
const LINK = /Guest link: (http:\/\/localhost:3000\/s\/([A-Za-z0-9_-]{43}))$/m

const db = drizzle(inject('databaseUrl'))

interface Result {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

async function seed(env: Record<string, string>): Promise<Result> {
  return run('pnpm', ['exec', 'tsx', 'scripts/seed-dev.ts'], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      GUEST_ORIGIN,
      ...env,
    },
  }).then(
    (output) => ({ code: 0, ...output }),
    (error: Result) => error,
  )
}

afterAll(async () => {
  await db.execute(
    sql`delete from guest_link where stay_id in (select id from stay where beds24_booking_id >= 900000000)`,
  )
  await db.execute(sql`delete from stay where beds24_booking_id >= 900000000`)
  await db.$client.end()
})

describe('pnpm seed:dev', () => {
  test('creates a stay with a guest link whose token matches the stored hash, and prints the link', async () => {
    const result = await seed({ DATABASE_URL: inject('databaseUrl') })
    expect(result.code).toBe(0)

    const token = LINK.exec(result.stdout)?.[2] ?? ''
    expect(token).not.toBe('')
    const found = await db.execute(sql`
      select s.status, s.arrival_on::text as arrival_on, s.departure_on::text as departure_on, l.expires_at > now() as is_open
      from guest_link l join stay s on s.id = l.stay_id
      where l.token_hash = ${hashToken(token)}`)
    expect(found.rows).toHaveLength(1)
    expect(found.rows[0]).toMatchObject({ status: 'confirmed', is_open: true })
  })

  test('refuses on a Railway environment, before touching the database', async () => {
    const result = await seed({
      DATABASE_URL: inject('databaseUrl'),
      RAILWAY_ENVIRONMENT_NAME: 'staging',
    })
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('Railway environment')
    expect(result.stdout).not.toContain('/s/')
  })

  test('refuses a database that is not on this machine', async () => {
    const result = await seed({
      DATABASE_URL: 'postgres://user:secret@db.example.test:5432/app',
    })
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('localhost')
    expect(result.stderr).not.toContain('secret')
    expect(result.stdout).not.toContain('/s/')
  })
})
