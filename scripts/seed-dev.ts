// Puts one stay with a working guest link into your LOCAL database and prints the link, so the guest pages can be
// opened by hand: `pnpm seed:dev` (after `pnpm db:migrate`). Run it again for another stay.
//
// It refuses to run against anything but a database on this machine: it stops when RAILWAY_ENVIRONMENT_NAME is set
// (Railway sets it in every real environment) or when DATABASE_URL does not point at localhost. Reads DATABASE_URL
// (and GUEST_ORIGIN, default http://localhost:3000) from the environment or .env.local.
//
// The stay arrives today and leaves in three days, on the first apartment in the database (the migrations add the
// owner's two; a bare database gets a demo apartment). The link is the only secret it creates and only its hash is
// stored, so the URL is printed once and cannot be shown again.
import { config } from 'dotenv'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { hashToken, newLinkToken } from '#/platform/crypto/tokens'
import { newId } from '#/shared/ids'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'

const LOCAL_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
])
const DEFAULT_GUEST_ORIGIN = 'http://localhost:3000'
const STAY_NIGHTS = 3
const LINK_LIFETIME_DAYS = 30
const DAY_MS = 86_400_000
// Beds24 booking ids are small numbers; this range keeps a made-up one apart from any real booking id.
const DEV_BOOKING_ID_START = 900_000_000
const DEV_BOOKING_ID_SPAN = 99_000_000
const DEMO_APARTMENT = { code: 'DEMO', name: 'Demo apartment', roomId: 1 }

/** Why this environment must not be seeded, or null when it is a local one. */
function refusalReason(env: NodeJS.ProcessEnv): string | null {
  if (env.RAILWAY_ENVIRONMENT_NAME) {
    return 'RAILWAY_ENVIRONMENT_NAME is set: this is a Railway environment.'
  }
  if (!env.DATABASE_URL) return 'DATABASE_URL is not set.'
  try {
    if (!LOCAL_HOSTS.has(new URL(env.DATABASE_URL).hostname)) {
      return 'DATABASE_URL does not point at localhost.'
    }
  } catch {
    return 'DATABASE_URL is not a valid URL.'
  }
  return null
}

async function apartmentId(db: ReturnType<typeof drizzle>): Promise<string> {
  const existing = await db.execute(
    sql`select id from apartment order by sort_order, code limit 1`,
  )
  const id: unknown = existing.rows[0]?.id
  if (typeof id === 'string') return id
  const created = newId()
  await db.execute(sql`
    insert into apartment (id, code, name, beds24_room_id)
    values (${created}, ${DEMO_APARTMENT.code}, ${DEMO_APARTMENT.name}, ${DEMO_APARTMENT.roomId})`)
  return created
}

async function main(): Promise<void> {
  config({ path: ['.env.local', '.env'], quiet: true })
  const refusal = refusalReason(process.env)
  if (refusal !== null) {
    process.stderr.write(`Refusing to seed: ${refusal}\n`)
    process.exitCode = 1
    return
  }
  const origin = process.env.GUEST_ORIGIN ?? DEFAULT_GUEST_ORIGIN
  const db = drizzle(process.env.DATABASE_URL ?? '')
  try {
    const stayId = newId()
    const token = newLinkToken()
    const arrival = sofiaDateOf(new Date())
    const bookingId =
      DEV_BOOKING_ID_START + Math.floor(Math.random() * DEV_BOOKING_ID_SPAN)
    const apartment = await apartmentId(db)
    await db.execute(sql`
      insert into stay (id, beds24_booking_id, beds24_room_id, apartment_id, status, beds24_status, channel,
        arrival_on, departure_on, beds24_modified_at, last_synced_at)
      select ${stayId}, ${bookingId}, beds24_room_id, id, 'confirmed', 'confirmed', 'direct',
        ${arrival}, ${addDays(arrival, STAY_NIGHTS)}, now(), now()
      from apartment where id = ${apartment}`)
    await db.execute(sql`
      insert into guest_link (id, stay_id, token_hash, expires_at)
      values (${newId()}, ${stayId}, ${hashToken(token)},
        ${new Date(Date.now() + LINK_LIFETIME_DAYS * DAY_MS).toISOString()})`)
    process.stdout.write(
      `Seeded a stay (${arrival}, ${STAY_NIGHTS} nights) on a local database.\nGuest link: ${origin}/s/${token}\n`,
    )
  } finally {
    await db.$client.end()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`Seeding failed: ${message}\n`)
  process.exitCode = 1
})
