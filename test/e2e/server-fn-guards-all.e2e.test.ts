// Every server function in the production build, called over HTTP without credentials. The list comes from the build's
// own manifest, so a function nobody remembered to list is still found: it must sit in a category (admin, guest or
// public by design) or this file fails. Admin functions answer 401 before they read their input, and guest functions
// given a link that opens nothing answer "unavailable" and nothing else. The same rules are checked in the source by
// src/server/server-fn-guards.test.ts; this file proves them in the code that ships.
import { readFileSync } from 'node:fs'
import { describe, expect, inject, test } from 'vitest'
import { categoryOf, scanServerFns } from '../support/server-fn-scan'
import type { ServerFnInfo } from '../support/server-fn-scan'

const { url, origin } = inject('server')
const SERVER_MANIFEST = '.output/server/_ssr/ssr.mjs'
const OWNER_REFUSAL = 'Owner sign-in required'
// Well-formed (43 characters) but opens no link, and a malformed one: a guest must not tell them apart.
const UNKNOWN_TOKEN = 'A'.repeat(43)
const MALFORMED_TOKEN = 'x'

const manifest = readFileSync(SERVER_MANIFEST, 'utf8')
const builtIds = new Map(
  [
    ...manifest.matchAll(
      /"([0-9a-f]{64})":\s*\{\s*functionName:\s*"(\w+)_createServerFn_handler"/g,
    ),
  ].map(([, id, name]) => [name, id]),
)
const scan = scanServerFns(process.cwd())
const inCategory = (category: 'admin' | 'guest' | 'public') =>
  scan.functions.filter((fn) => categoryOf(fn) === category)

/**
 * What each guest function needs besides the token to get past its input check, so the call reaches the link lookup.
 * A guest function missing here fails the test below: add it with harmless input.
 */
const GUEST_EXTRA_INPUT: Readonly<Record<string, Record<string, unknown>>> = {
  getGuestShell: {},
  getGuestHome: {},
  getGuestAccess: {},
  pressCodeNotWorkingFn: {},
  getGuestGuide: { slug: 'welcome' },
  getGuestProblems: {},
  sendProblemReportFn: { clientId: 'probe', category: 'other', message: 'x' },
  getCheckInForm: {},
  getCheckInDraft: { guestId: 'probe' },
  saveCheckInGuest: { identity: {}, entryMethod: 'typed' },
  confirmCheckInGuestCard: { guestId: 'probe', identity: {} },
  acceptCheckInRules: { version: 1 },
  confirmCheckInPrivacyNotice: {},
  submitCheckInForm: {},
}

interface Node {
  t: number
  s?: unknown
  i?: number
  p?: { k: string[]; v: Node[] }
  o?: number
}

/** A string, number or plain object in Seroval's JSON form, which is how the client sends server function input. */
function encode(value: unknown, counter = { next: 0 }): Node {
  if (typeof value === 'string') return { t: 1, s: value }
  if (typeof value === 'number') return { t: 0, s: value }
  if (typeof value !== 'object' || value === null)
    throw new Error('The probe input holds strings, numbers and objects only')
  const entries = Object.entries(value)
  const i = counter.next++
  return {
    t: 10,
    i,
    p: {
      k: entries.map(([key]) => key),
      v: entries.map(([, item]) => encode(item, counter)),
    },
    o: 0,
  }
}

const payloadOf = (data: object): string =>
  JSON.stringify({ t: encode({ data, context: {} }), f: 127, m: [] })

let lastIp = 0
/** Each call from its own address, so the guest link limiter never blocks one call because of another. */
const nextIp = () => `198.51.100.${++lastIp}`

function idOf(fn: ServerFnInfo): string {
  const id = builtIds.get(fn.name)
  if (!id) throw new Error(`${fn.name} is not in ${SERVER_MANIFEST}`)
  return id
}

/** Calls the function as a browser on the app's own origin would (so CSRF lets it through), with no cookie. */
async function call(
  fn: ServerFnInfo,
  data: object,
): Promise<{ status: number; body: string }> {
  const headers = {
    'x-tsr-serverFn': 'true',
    accept: 'application/json',
    origin,
    'sec-fetch-site': 'same-origin',
    'x-real-ip': nextIp(),
  }
  const response =
    fn.method === 'GET'
      ? await fetch(
          `${url}/_serverFn/${idOf(fn)}?payload=${encodeURIComponent(payloadOf(data))}`,
          { headers },
        )
      : await fetch(`${url}/_serverFn/${idOf(fn)}`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: payloadOf(data),
        })
  return { status: response.status, body: await response.text() }
}

describe('the list of server functions', () => {
  test('the build holds exactly the functions the source declares', () => {
    const declared = scan.functions.map((fn) => fn.name).sort()
    expect([...builtIds.keys()].sort()).toEqual(declared)
  })

  test('every function is in a category', () => {
    const unplaced = scan.functions
      .filter((fn) => categoryOf(fn) === null)
      .map((fn) => `${fn.name} (${fn.file})`)
    expect(unplaced).toEqual([])
    expect(scan.strayUses).toEqual([])
  })

  test('every guest function has a probe input', () => {
    expect(
      inCategory('guest')
        .map((fn) => fn.name)
        .sort(),
    ).toEqual(Object.keys(GUEST_EXTRA_INPUT).sort())
  })
})

describe('admin functions without a session cookie', () => {
  // The refusal comes before the input check, so an empty input is enough.
  test.each(inCategory('admin').map((fn) => [fn.name, fn] as const))(
    '%s answers 401 and nothing else',
    async (_name, fn) => {
      const { status, body } = await call(fn, {})
      expect(status).toBe(401)
      expect(body).toContain(OWNER_REFUSAL)
      // An error and no result: the handler did not run.
      expect(body).not.toContain('"result"')
    },
  )
})

describe('guest functions with a link that opens nothing', () => {
  test.each(inCategory('guest').map((fn) => [fn.name, fn] as const))(
    '%s answers "unavailable" and nothing else',
    async (name, fn) => {
      const extra = GUEST_EXTRA_INPUT[name] ?? {}
      const unknown = await call(fn, { token: UNKNOWN_TOKEN, ...extra })
      expect([200, 404]).toContain(unknown.status)
      expect(unknown.body).toContain('"unavailable"')
      expect(unknown.body).not.toContain('"ok"')
      // A guessed link and a malformed one look the same, so nobody can tell a near miss from a wild guess.
      const malformed = await call(fn, { token: MALFORMED_TOKEN, ...extra })
      expect(malformed.status).toBe(unknown.status)
      expect(malformed.body).toBe(unknown.body)
    },
  )
})

describe('public functions', () => {
  test('getOwnerStatus tells a caller with no session only that it is signed out', async () => {
    const fn = inCategory('public').find((f) => f.name === 'getOwnerStatus')
    expect(fn).toBeDefined()
    if (!fn) return
    const { status, body } = await call(fn, {})
    expect(status).toBe(200)
    expect(body).toContain('"signedIn"')
    // Three booleans about the caller; no account detail is in the answer.
    expect(body).not.toMatch(/email|name/i)
  })
})
