// Applies the SQL migrations in drizzle/ to DATABASE_URL: `pnpm db:migrate`, Railway's pre-deploy command. A failed
// migration stops the deploy and the old container keeps serving.
//
// Plain JavaScript on runtime dependencies only (drizzle-orm and pg): Railway's pre-deploy step runs without the dev
// dependencies, so it cannot use drizzle-kit. It records applied migrations in the same table drizzle-kit uses
// (drizzle.__drizzle_migrations), so databases that drizzle-kit migrated before carry on without re-applying anything.
// Locally, `pnpm db:migrate` loads .env and .env.local first (see package.json); on Railway the variable is already set.
//
// The pre-deploy runs while the old container still serves, and a migration that alters a table waits for every open
// transaction on it, while every new query on that table queues behind the migration. So the session has a lock
// timeout: a migration that cannot get its locks within MIGRATION_LOCK_TIMEOUT_MS fails (the old container keeps
// serving) instead of stalling live traffic; deploying again retries it.
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../drizzle', import.meta.url))
const MIGRATION_LOCK_TIMEOUT_MS = 10_000

const url = process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL is not set')
  process.exit(1)
}

const db = drizzle({
  connection: {
    connectionString: url,
    lock_timeout: MIGRATION_LOCK_TIMEOUT_MS,
  },
})
try {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })
  console.log('Migrations applied')
} catch (error) {
  console.error('Migration failed:', error)
  process.exitCode = 1
} finally {
  await db.$client.end()
}
