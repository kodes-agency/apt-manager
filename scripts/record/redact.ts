// Takes a captured exchange and makes it safe to commit: tokens, keys, PINs, guest names and contact data, guest-link
// tokens and account identifiers are replaced by placeholders of the same kind (a string stays a string, a number a
// number), so the file still shows the SHAPE the vendor uses, which is all the contract suites compare. Three layers:
//   1. literal secrets from the environment are removed wherever they appear (path, query, body, headers);
//   2. keys known to hold secrets or personal data are blanked, booking objects keep only the fields the adapter
//      reads (an unknown field of a booking is blanked, never kept), and SwitchBot device-list entries keep only theirs
//      (any other field is dropped);
//   3. `findLeaks` looks at the finished text once more and the script refuses to write a file it flags.
import type { Exchange } from '../../test/support/exchange'

export const REDACTED = '<redacted>'
const PLACEHOLDER_EMAIL = 'redacted@example.test'
const GUEST_LINK_TOKEN = /\/s\/[A-Za-z0-9_-]{43}/g
const GUEST_LINK_TOKEN_PLACEHOLDER = `/s/${'A'.repeat(43)}`
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const MIN_SECRET_LENGTH = 6

/** Keys whose values are credentials or one-time values: blanked wherever they appear. */
const SECRET_KEYS: ReadonlySet<string> = new Set([
  'token',
  'refreshtoken',
  'access_token',
  'accesstoken',
  'authorization',
  'password',
  'iv',
  'secret',
  'sign',
  'nonce',
  'apikey',
  'api_key',
])

/** Keys whose values describe a person or an account: blanked wherever they appear. */
const PERSONAL_KEYS: ReadonlySet<string> = new Set([
  'firstname',
  'lastname',
  'first_name',
  'last_name',
  'username',
  'email',
  'phone',
  'mobile',
  'address',
  'address2',
  'city',
  'state',
  'postcode',
  'notes',
  'comments',
  'company',
  'chat_id',
  'chat',
  'from',
  'to',
  'devicename',
])

export interface RedactionPlan {
  /** Credentials and other literal values to remove wherever they appear. */
  readonly secrets: readonly string[]
  /** Stand-ins for identifiers kept in the file (a real device id becomes its fixture id), applied everywhere. */
  readonly pseudonyms?: ReadonlyMap<string, string>
  /** The prefix of the codes this app creates: other key names in a SwitchBot key list are replaced. */
  readonly ownCodePrefix?: string
  /** The booking fields the adapter reads; any other field of a booking object is blanked. */
  readonly bookingFields?: ReadonlySet<string>
  /**
   * The device fields the adapter reads: every entry of a `deviceList` or `infraredRemoteList` keeps only these, and
   * any other field (a name the owner chose) is dropped. `keyFields` does the same for each key of a `keyList`.
   */
  readonly deviceFields?: ReadonlySet<string>
  readonly keyFields?: ReadonlySet<string>
}

const usableSecrets = (plan: RedactionPlan): string[] =>
  plan.secrets.filter((s) => s.length >= MIN_SECRET_LENGTH)

function scrubText(text: string, plan: RedactionPlan): string {
  let out = text
  for (const secret of usableSecrets(plan)) {
    out = out.split(secret).join(REDACTED)
    out = out.split(encodeURIComponent(secret)).join(REDACTED)
  }
  for (const [real, pseudonym] of plan.pseudonyms ?? []) {
    out = out.split(real).join(pseudonym)
  }
  return out
    .replace(GUEST_LINK_TOKEN, GUEST_LINK_TOKEN_PLACEHOLDER)
    .replace(EMAIL, PLACEHOLDER_EMAIL)
}

/** The same kind of value with the content blanked; nested objects and arrays are blanked leaf by leaf. */
function blank(value: unknown): unknown {
  if (typeof value === 'string') return REDACTED
  if (typeof value === 'number') return 0
  if (Array.isArray(value)) return value.map(blank)
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, blank(inner)]),
    )
  }
  return value
}

/** The object with only the allowed keys; anything else is left as it is. */
function pick(
  value: unknown,
  allowed: ReadonlySet<string> | undefined,
): unknown {
  if (allowed === undefined || typeof value !== 'object' || value === null)
    return value
  if (Array.isArray(value)) return value
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => allowed.has(key)),
  )
}

/** A device list entry reduced to the allowed fields, its key list to the allowed key fields. */
function pickDevice(device: unknown, plan: RedactionPlan): unknown {
  const kept = pick(device, plan.deviceFields)
  if (typeof kept !== 'object' || kept === null || Array.isArray(kept))
    return kept
  const { keyList } = kept as { keyList?: unknown }
  return Array.isArray(keyList)
    ? { ...kept, keyList: keyList.map((key) => pick(key, plan.keyFields)) }
    : kept
}

/** An OTA reference keeps its look (letters and digits) but not its value. */
const maskReference = (value: string): string =>
  value.replace(/[A-Za-z]/g, 'X').replace(/[0-9]/g, '0')

function redactKeyList(keys: unknown[], plan: RedactionPlan): unknown[] {
  let other = 0
  return keys.map((key) => {
    if (typeof key !== 'object' || key === null) return key
    const entry = { ...(key as Record<string, unknown>) }
    const name = entry.name
    const isOwn =
      typeof name === 'string' &&
      plan.ownCodePrefix !== undefined &&
      name.startsWith(plan.ownCodePrefix)
    if (typeof name === 'string' && !isOwn) {
      other += 1
      entry.name = `Other code ${other}`
    }
    return entry
  })
}

function redactValue(
  value: unknown,
  plan: RedactionPlan,
  insideBooking = false,
): unknown {
  if (typeof value === 'string') return scrubText(value, plan)
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, plan, insideBooking))
  }
  if (typeof value !== 'object' || value === null) return value
  const isForeignInfoItem =
    insideBooking && (value as { code?: unknown }).code !== 'GUESTLINK'
  const out: Record<string, unknown> = {}
  for (const [key, inner] of Object.entries(value)) {
    // Only the GUESTLINK info item's text is ours (its link token is masked); another item's text is the owner's.
    out[key] =
      isForeignInfoItem && key === 'text'
        ? blank(inner)
        : redactEntry(key, inner, plan, insideBooking)
  }
  return out
}

function redactEntry(
  key: string,
  inner: unknown,
  plan: RedactionPlan,
  insideBooking: boolean,
): unknown {
  const lower = key.toLowerCase()
  if (SECRET_KEYS.has(lower) || PERSONAL_KEYS.has(lower)) return blank(inner)
  if (insideBooking && lower === 'apireference' && typeof inner === 'string') {
    return maskReference(inner)
  }
  if (
    insideBooking &&
    plan.bookingFields !== undefined &&
    !plan.bookingFields.has(key)
  ) {
    return blank(inner)
  }
  if (
    (lower === 'devicelist' || lower === 'infraredremotelist') &&
    plan.deviceFields !== undefined &&
    Array.isArray(inner)
  ) {
    return redactValue(
      inner.map((device) => pickDevice(device, plan)),
      plan,
    )
  }
  if (lower === 'keylist' && Array.isArray(inner)) {
    return redactValue(redactKeyList(inner, plan), plan)
  }
  // Booking objects: the items of a bookings page, and the booking of a webhook body.
  if ((lower === 'data' || lower === 'booking') && plan.bookingFields) {
    return markBookings(inner, plan)
  }
  return redactValue(inner, plan, insideBooking)
}

function markBookings(value: unknown, plan: RedactionPlan): unknown {
  if (Array.isArray(value)) return value.map((item) => markBookings(item, plan))
  return typeof value === 'object' && value !== null
    ? redactValue(value, plan, true)
    : redactValue(value, plan)
}

function redactQuery(
  query: Exchange['request']['query'],
  plan: RedactionPlan,
): Exchange['request']['query'] {
  if (query === undefined) return undefined
  return Object.fromEntries(
    Object.entries(query).map(([name, values]) => [
      name,
      SECRET_KEYS.has(name.toLowerCase())
        ? values.map(() => REDACTED)
        : values.map((v) => scrubText(v, plan)),
    ]),
  )
}

export function redactExchange(
  exchange: Exchange,
  plan: RedactionPlan,
): Exchange {
  const { request, response } = exchange
  return {
    meta: exchange.meta,
    request: {
      method: request.method,
      path: scrubText(request.path, plan),
      ...(request.query === undefined
        ? {}
        : { query: redactQuery(request.query, plan) }),
      ...(request.body === undefined
        ? {}
        : { body: redactValue(request.body, plan) }),
    },
    response: {
      status: response.status,
      ...(response.headers === undefined
        ? {}
        : {
            headers: Object.fromEntries(
              Object.entries(response.headers).map(([name, value]) => [
                name,
                scrubText(value, plan),
              ]),
            ),
          }),
      body: redactValue(response.body, plan),
    },
  }
}

/** What is still in a finished exchange that must not be: a literal secret, an address, an authorization value. */
export function findLeaks(exchange: Exchange, plan: RedactionPlan): string[] {
  const text = JSON.stringify(exchange)
  const leaks: string[] = []
  for (const secret of usableSecrets(plan)) {
    if (text.includes(secret)) leaks.push('a configured secret')
  }
  for (const real of plan.pseudonyms?.keys() ?? []) {
    if (real.length >= MIN_SECRET_LENGTH && text.includes(real)) {
      leaks.push('an identifier that should have been replaced')
    }
  }
  const emails = text.match(EMAIL) ?? []
  if (emails.some((address) => address !== PLACEHOLDER_EMAIL)) {
    leaks.push('an email address')
  }
  if (/bearer\s+[A-Za-z0-9._-]{8,}/i.test(text)) leaks.push('a bearer token')
  return [...new Set(leaks)]
}
