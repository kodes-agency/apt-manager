// Guest server functions over HTTP against the production build, as browsers without Fetch Metadata call them
// (Safari and WKWebView before 16.4 send no Sec-Fetch-Site), and what a failing server function sends back.
// The guest origin as a second trusted origin is covered by src/platform/csrf.test.ts: this server runs without
// GUEST_ORIGIN, which test/e2e/admin-stays.e2e.test.ts relies on.
import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import { clearGuestData, db, seedStay } from '../support/guest-pages-seed'

const { url, origin } = inject('server')
const SERVER_MANIFEST = '.output/server/_ssr/ssr.mjs'
const CSRF_REFUSAL = 'Forbidden'
// A well-formed token that opens no link, for calls that CSRF refuses before any lookup.
const UNKNOWN_TOKEN = 'A'.repeat(43)

let lastIp = 0
/** Each call from its own address, so the guest link limiter does not mix calls. */
const nextIp = () => `198.51.100.${++lastIp}`

let fnIds: ReadonlyMap<string, string>
/** The token of a live link: never print it. */
let liveToken: string

beforeAll(async () => {
  await clearGuestData()
  ;({ token: liveToken } = await seedStay({ arrivalIn: 1, departureIn: 3 }))
  const source = await readFile(SERVER_MANIFEST, 'utf8')
  fnIds = new Map(
    [
      ...source.matchAll(
        /"([0-9a-f]{64})":\s*\{\s*functionName:\s*"(\w+)_createServerFn_handler"/g,
      ),
    ].map(([, id, name]) => [name, id]),
  )
})

/** `{ data: { token }, context: {} }` in Seroval's JSON form, as the client sends server function input. */
function tokenPayload(token: string | number): string {
  const value =
    typeof token === 'string' ? { t: 1, s: token } : { t: 0, s: token }
  return JSON.stringify({
    t: {
      t: 10,
      i: 0,
      p: {
        k: ['data', 'context'],
        v: [
          { t: 10, i: 1, p: { k: ['token'], v: [value] }, o: 0 },
          { t: 10, i: 2, p: { k: [], v: [] }, o: 0 },
        ],
      },
      o: 0,
    },
    f: 127,
    m: [],
  })
}

function fnUrl(name: string): string {
  const id = fnIds.get(name)
  if (!id) throw new Error(`No server function ${name} in ${SERVER_MANIFEST}`)
  return `${url}/_serverFn/${id}`
}

const baseHeaders = () => ({
  'x-tsr-serverFn': 'true',
  accept: 'application/json',
  'x-real-ip': nextIp(),
})

function postGuest(
  name: string,
  token: string | number,
  headers: Record<string, string>,
): Promise<Response> {
  return fetch(fnUrl(name), {
    method: 'POST',
    headers: {
      ...baseHeaders(),
      'content-type': 'application/json',
      ...headers,
    },
    body: tokenPayload(token),
  })
}

/** A GET server function (the owner's pages still read by GET), called with no input. */
function getFn(
  name: string,
  headers: Record<string, string>,
): Promise<Response> {
  return fetch(fnUrl(name), { headers: { ...baseHeaders(), ...headers } })
}

afterAll(async () => {
  await db.$client.end()
})

describe('CSRF without Sec-Fetch-Site (older Safari)', () => {
  test('a guest POST with a trusted Origin gets through', async () => {
    const response = await postGuest('submitCheckInForm', liveToken, { origin })
    expect(response.status).toBe(200)
    expect(await response.text()).not.toBe(CSRF_REFUSAL)
  })

  test('a guest read carrying only its same-origin Referer gets through', async () => {
    // Guest pages send Referrer-Policy: same-origin, so their own calls carry this.
    const response = await postGuest('getGuestShell', liveToken, {
      referer: `${origin}/s/${liveToken}`,
    })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('ok')
  })

  test('a foreign Origin or Referer is refused', async () => {
    const post = await postGuest('submitCheckInForm', UNKNOWN_TOKEN, {
      origin: 'https://evil.example',
    })
    expect(post.status).toBe(403)
    const read = await postGuest('getGuestShell', liveToken, {
      referer: 'https://evil.example/page',
    })
    expect(read.status).toBe(403)
  })

  test('a call with no signal at all is refused, GET included', async () => {
    expect(
      (await postGuest('submitCheckInForm', UNKNOWN_TOKEN, {})).status,
    ).toBe(403)
    expect((await postGuest('getGuestShell', liveToken, {})).status).toBe(403)
    const get = await getFn('getOwnerStatus', {})
    expect(get.status).toBe(403)
    expect(await get.text()).toBe(CSRF_REFUSAL)
  })
})

describe('a failing server function', () => {
  test('sends a generic error, not its own message', async () => {
    // A token that is not a string fails the input check inside the function's middleware chain.
    const response = await postGuest('submitCheckInForm', 123, {
      origin,
      'sec-fetch-site': 'same-origin',
    })
    const body = await response.text()
    expect(body).toContain('Something went wrong')
    expect(body).not.toContain('A link token is required')
    expect(body).not.toMatch(/stack|Failed query|params:/)
  })
})
