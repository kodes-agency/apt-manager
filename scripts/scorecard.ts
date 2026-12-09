// The v1 scorecard: `pnpm scorecard`. Prints, per month of arrival, how the app is doing against the product spec's
// success criteria 1-4 and 7 (the definitions are in src/flows/v1-scorecard.ts). Counts only: no guest names or other
// personal data are read or printed.
//
//   DATABASE_URL=postgres://... pnpm scorecard
//
// Reads DATABASE_URL from the environment or .env.local. It only reads, in one read-only transaction, so it is safe
// against the production database (use the Postgres service's public URL with ?sslmode=no-verify on Railway). The
// host it reads from is printed first, never the user or password.
import { config } from 'dotenv'
import { drizzle } from 'drizzle-orm/node-postgres'
import { z } from 'zod'
import { loadV1Scorecard } from '#/flows/v1-scorecard'
import { createPool } from '#/platform/db/client'
import { sofiaDateOf } from '#/shared/sofia-time'
import { formatScorecard } from './scorecard-format'

async function main(): Promise<void> {
  config({ path: ['.env.local', '.env'], quiet: true })
  const url = z.url().parse(process.env.DATABASE_URL, {
    error: () => 'Set DATABASE_URL to the database to read',
  })
  const pool = createPool(url)
  try {
    const now = new Date()
    process.stdout.write(`Reading from ${new URL(url).host}\n\n`)
    const months = await loadV1Scorecard({
      db: drizzle(pool),
      now: () => now,
    })
    process.stdout.write(`${formatScorecard(months, sofiaDateOf(now))}\n`)
  } finally {
    await pool.end()
  }
}

await main()
