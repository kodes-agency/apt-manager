// Sends a fake Beds24 booking webhook to the STAGING app, so the whole guest and owner flow can be walked without
// Beds24: the stay appears in the admin, "Replace link" there gives the guest link. Never for production: it refuses
// any host that is not a staging or local one.
//
//   pnpm exec tsx scripts/send-test-booking.ts --apartment A10 --arrival 2026-12-08 --nights 2
//   pnpm exec tsx scripts/send-test-booking.ts --id 99012345 --arrival 2026-12-09 --nights 3   (change it)
//   pnpm exec tsx scripts/send-test-booking.ts --id 99012345 --status cancelled                (cancel it)
//
// Reads STAGING_URL and BEDS24_WEBHOOK_SECRET from .secrets/staging.env (or --env-file). The body follows the
// handwritten fixture in test/fixtures/beds24 (Beds24 V2 booking webhook); the guest is always "Test Guest".
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { z } from 'zod'

const ROOMS = { A10: 761494, A11: 761495 } as const
const PROPERTY_ID = 369898
const TEST_ID_BASE = 99_000_000
const TEST_ID_RANGE = 1_000_000
const DAY_MS = 86_400_000

const argsSchema = z.object({
  apartment: z.enum(['A10', 'A11']).default('A10'),
  arrival: z.iso.date().optional(),
  nights: z.coerce.number().int().min(1).max(30).default(2),
  status: z.enum(['confirmed', 'cancelled']).default('confirmed'),
  id: z.coerce
    .number()
    .int()
    .min(TEST_ID_BASE)
    .max(TEST_ID_BASE + TEST_ID_RANGE - 1)
    .optional(),
  adults: z.coerce.number().int().min(1).max(10).default(2),
  children: z.coerce.number().int().min(0).max(10).default(0),
  channel: z.enum(['airbnb', 'booking', 'direct']).default('airbnb'),
  'env-file': z.string().default('.secrets/staging.env'),
  'dry-run': z.boolean().default(false),
})

function readEnvFile(path: string): { url: URL; secret: string } {
  const entries = Object.fromEntries(
    readFileSync(path, 'utf8')
      .split('\n')
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => [
        line.slice(0, line.indexOf('=')),
        line.slice(line.indexOf('=') + 1),
      ]),
  )
  const url = new URL(
    z.url().parse(entries.STAGING_URL, {
      error: () => `STAGING_URL missing in ${path}`,
    }),
  )
  const isSafeHost =
    url.hostname.includes('staging') || url.hostname === 'localhost'
  if (!isSafeHost)
    throw new Error(`Refusing ${url.hostname}: only a staging or local host`)
  const secret = z
    .string()
    .min(32)
    .parse(entries.BEDS24_WEBHOOK_SECRET, {
      error: () => `BEDS24_WEBHOOK_SECRET missing in ${path}`,
    })
  return { url, secret }
}

function bookingBody(args: z.infer<typeof argsSchema>, id: number, now: Date) {
  const arrival = args.arrival ?? now.toISOString().slice(0, 10)
  const departure = new Date(Date.parse(arrival) + args.nights * DAY_MS)
    .toISOString()
    .slice(0, 10)
  const at = now.toISOString().replace(/\.\d{3}Z$/, 'Z')
  return {
    timeStamp: at,
    booking: {
      id,
      masterId: null,
      propertyId: PROPERTY_ID,
      roomId: ROOMS[args.apartment],
      unitId: 1,
      roomQty: 1,
      status: args.status,
      subStatus: 'none',
      statusCode: 0,
      arrival,
      departure,
      arrivalTime: '',
      numAdult: args.adults,
      numChild: args.children,
      title: '',
      firstName: 'Test',
      lastName: 'Guest',
      email: 'test-guest@example.test',
      phone: '',
      mobile: '',
      country2: 'BG',
      lang: 'en',
      channel: args.channel,
      apiSourceId: 0,
      apiSource: args.channel,
      apiReference: `TEST${id}`,
      referer: '',
      allowChannelUpdate: 'all',
      allowAutoAction: 'enable',
      bookingTime: at,
      modifiedTime: at,
      cancelTime: args.status === 'cancelled' ? at : null,
      price: 100 * args.nights,
    },
    infoItems: [],
    invoiceItems: [],
    messages: [],
    retries: 0,
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      apartment: { type: 'string' },
      arrival: { type: 'string' },
      nights: { type: 'string' },
      status: { type: 'string' },
      id: { type: 'string' },
      adults: { type: 'string' },
      children: { type: 'string' },
      channel: { type: 'string' },
      'env-file': { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  })
  const args = argsSchema.parse(values)
  if (args.status === 'cancelled' && args.id === undefined)
    throw new Error('--status cancelled needs --id')
  const id = args.id ?? TEST_ID_BASE + Math.floor(Math.random() * TEST_ID_RANGE)
  const body = bookingBody(args, id, new Date())
  const { booking } = body
  console.log(
    `Booking ${id}: ${args.apartment}, ${booking.arrival} → ${booking.departure}, ${booking.status}, ` +
      `${booking.numAdult} adults, ${booking.numChild} children, ${booking.channel}`,
  )
  if (args['dry-run']) return
  const { url, secret } = readEnvFile(args['env-file'])
  const response = await fetch(new URL('/webhooks/beds24', url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-webhook-secret': secret },
    body: JSON.stringify(body),
  })
  console.log(
    `${url.host} answered ${response.status} ${(await response.text()).slice(0, 200)}`,
  )
  if (!response.ok) process.exitCode = 1
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
