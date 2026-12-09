// Break-glass: signs the owner out everywhere by deleting every Better Auth session in the database DATABASE_URL
// points at (a stolen laptop or phone, a leaked session cookie). The next admin page asks for the password and the
// authenticator code again. Sessions are not cached in cookies, so this takes effect at once.
//
//   DATABASE_URL=... pnpm exec tsx scripts/revoke-sessions.ts --yes
//
// For Railway, use the Postgres service's public URL with ?sslmode=no-verify. Without --yes nothing is deleted.
// Prints the number of sessions deleted and nothing else.
import { drizzle } from 'drizzle-orm/node-postgres'
import { z } from 'zod'
import * as authSchema from '#/platform/db/auth-schema'

const CONFIRM_FLAG = '--yes'

async function main(): Promise<void> {
  if (!process.argv.slice(2).includes(CONFIRM_FLAG)) {
    throw new Error(
      `This deletes every owner session. Run it again with ${CONFIRM_FLAG} to go ahead.`,
    )
  }
  const databaseUrl = z
    .string()
    .regex(/^postgres(ql)?:\/\//)
    .parse(process.env.DATABASE_URL, {
      error: () => 'Set DATABASE_URL to the postgres:// URL of the database',
    })
  const db = drizzle(databaseUrl, { schema: authSchema })
  try {
    const deleted = await db
      .delete(authSchema.session)
      .returning({ id: authSchema.session.id })
    process.stdout.write(
      `Revoked ${deleted.length} session${deleted.length === 1 ? '' : 's'}.\n`,
    )
  } finally {
    await db.$client.end()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`Sessions not revoked: ${message}\n`)
  process.exitCode = 1
})
