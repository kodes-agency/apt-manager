// Records Beds24 API V2 replies into test/fixtures/beds24/recorded/ (redacted), by running the real adapters through a
// recording fetch. The contract suites then replay them (test/contracts).
//
// Beds24 has one account, the LIVE one production uses; staging has no Beds24 token. So this script always runs
// against the live account, and says so: it refuses to start without `--live-account`, and every file it writes is
// labelled `live-account`, never staging. It needs only the live refresh token:
//
//   BEDS24_REFRESH_TOKEN=... pnpm record:beds24 --live-account
//
// Read-only by default: it lists recent bookings, reads one with and one without a guest link and one that does not
// exist (the source is built with writes off), and checks that a wrong refresh token is refused. It never sends a real
// message. `--probe-message-refusal` adds one POST: a chat message to booking 999 999 999, which does not exist, to
// record the shape of a refusal; it reaches no guest. Guest names, contact data, notes and prices are blanked, other
// info-item texts too, and the guest-link token is masked; the file keeps only the fields the adapter reads.
// `--dry-run` makes the calls and checks but writes no file.
import {
  createBeds24BookingSource,
  createBeds24GuestMessenger,
  createMemoryTokenStore,
} from '#/integrations/beds24'
import { BEDS24_EXCHANGE_NAMES } from '../test/fixtures/beds24/exchanges'
import { runRecording } from './record/run'
import type { RecordingSession } from './record/run'

const DAY_MS = 86_400_000
const UNKNOWN_BOOKING = 999_999_999
const RECORDING_TEXT = 'Contract recording: please ignore this test message.'
/** The opt-in for the one write: a message to UNKNOWN_BOOKING, to record how Beds24 refuses it. */
const PROBE_MESSAGE_REFUSAL = '--probe-message-refusal'
/** The booking fields the adapters read, plus harmless ones; anything else of a booking is blanked. */
const BOOKING_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'masterId',
  'propertyId',
  'roomId',
  'unitId',
  'roomQty',
  'status',
  'subStatus',
  'arrival',
  'departure',
  'numAdult',
  'numChild',
  'apiSourceId',
  'apiSource',
  'apiReference',
  'channel',
  'modifiedTime',
  'bookingTime',
  'cancelTime',
  'infoItems',
  'code',
  'text',
  'createTime',
])

const latest = (session: RecordingSession) => session.recorder.captured().at(-1)

function config(refreshToken: string, session: RecordingSession) {
  return {
    refreshToken,
    tokenStore: createMemoryTokenStore(),
    fetchImpl: session.recorder.fetchImpl,
    // One try per call: a refusal is recorded once, and a script must not retry against a credit limit.
    http: { retries: 0 },
  }
}

await runRecording({
  vendor: 'beds24',
  account: 'live',
  requiredVars: ['BEDS24_REFRESH_TOKEN'],
  secretVars: ['BEDS24_REFRESH_TOKEN', 'BEDS24_WEBHOOK_SECRET'],
  knownNames: BEDS24_EXCHANGE_NAMES,
  plan: { bookingFields: BOOKING_FIELDS },
  run: async (session) => {
    const refreshToken = session.env.BEDS24_REFRESH_TOKEN ?? ''
    const source = createBeds24BookingSource({
      ...config(refreshToken, session),
      webhookSecret: 'x'.repeat(64),
      writesEnabled: false,
    })

    const now = Date.now()
    const listed = await source.listChanged({
      modifiedSince: new Date(now - 90 * DAY_MS),
      departureFrom: new Date(now - 30 * DAY_MS).toISOString().slice(0, 10),
    })
    if (!listed.ok) throw new Error(`listChanged failed: ${listed.error.kind}`)
    const calls = session.recorder.captured()
    const tokenCall = calls.at(0)
    session.keep('auth-token', tokenCall)
    session.keep('bookings-list', latest(session))
    const accessToken = (tokenCall?.body as { token?: string } | null)?.token

    const bookings = listed.value.snapshots
    const withLink = bookings.find((b) => b.guestLinkItem)
    const withoutLink = bookings.find(
      (b) => b.guestLinkItem === null && b.status !== 'cancelled',
    )
    for (const [name, found] of [
      ['booking-with-link', withLink],
      ['booking-without-link', withoutLink],
    ] as const) {
      if (found === undefined) {
        console.log(
          `No listed booking fits ${name}: its handwritten stand-in stays.`,
        )
        continue
      }
      await source.getBooking(found.bookingId)
      session.keep(name, latest(session))
    }

    await source.getBooking(UNKNOWN_BOOKING)
    session.keep('booking-unknown', latest(session))

    const refused = createBeds24BookingSource({
      ...config('x'.repeat(160), session),
      webhookSecret: 'x'.repeat(64),
      writesEnabled: false,
    })
    await refused.listChanged({
      modifiedSince: new Date(now),
      departureFrom: '2026-01-01',
    })
    const refusal = latest(session)
    if (
      refusal !== undefined &&
      refusal.status >= 400 &&
      refusal.status < 500
    ) {
      session.keep('auth-refused', refusal)
    } else {
      console.log(
        `A wrong refresh token answered HTTP ${refusal?.status}: auth-refused not recorded.`,
      )
    }

    if (session.args.includes(PROBE_MESSAGE_REFUSAL)) {
      const { http: _http, ...messengerConfig } = config(refreshToken, session)
      const messenger = createBeds24GuestMessenger({
        ...messengerConfig,
        writesEnabled: true,
      })
      await messenger.sendGuestMessage({
        bookingId: UNKNOWN_BOOKING,
        text: RECORDING_TEXT,
      })
      session.keep('message-refused', latest(session))
    } else {
      console.log(
        `No message was sent (read-only): add ${PROBE_MESSAGE_REFUSAL} to record message-refused.`,
      )
    }

    return { extraSecrets: accessToken === undefined ? [] : [accessToken] }
  },
})
