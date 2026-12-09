// One HTTP exchange with a vendor (the request we sent, the reply we got) as a JSON file, the unit the contract suites
// replay and the `record:<vendor>` scripts write. `test/fixtures/<vendor>/recorded/<name>.json` is a recording from the
// staging account (redacted, with its date). While a name has no recording, `exchangeLibrary` serves the handwritten
// stand-in kept in `test/fixtures/<vendor>/exchanges.ts`, marked `source: 'handwritten'`, so a contract run says which
// vendor behaviour is still only our reading of the docs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

export const FIXTURES_ROOT = fileURLToPath(
  new URL('../fixtures', import.meta.url),
)

const exchangeSchema = z.object({
  meta: z.object({
    source: z.enum(['recorded', 'handwritten']),
    /** ISO time of the recording; null for a handwritten stand-in. */
    recordedAt: z.string().nullable(),
    /** Where the recording came from, e.g. "staging" (never a token or an account name). */
    environment: z.string().optional(),
    /** What the recorder verified live and cannot be seen in the redacted body, e.g. that listed PINs decrypted. */
    checks: z.record(z.string(), z.string()).optional(),
  }),
  request: z.object({
    method: z.string(),
    /** The path; a secret segment is written `<redacted>` and matches any one segment of the real path. */
    path: z.string(),
    /** Query parameter names and their values, in request order. */
    query: z.record(z.string(), z.array(z.string())).optional(),
    /** The JSON body we sent, redacted. Only its shape is compared on replay. */
    body: z.unknown().optional(),
  }),
  response: z.object({
    status: z.number().int(),
    headers: z.record(z.string(), z.string()).optional(),
    /** The parsed JSON body; null for an empty one. */
    body: z.unknown(),
  }),
})

export type Exchange = z.infer<typeof exchangeSchema>
export type HandwrittenExchange = Omit<Exchange, 'meta'>

export const recordedDir = (vendor: string): string =>
  join(FIXTURES_ROOT, vendor, 'recorded')

export const recordedPath = (vendor: string, name: string): string =>
  join(recordedDir(vendor), `${name}.json`)

/** Writes a recording; used by the record scripts only. */
export function writeExchange(
  vendor: string,
  name: string,
  exchange: Exchange,
): string {
  const file = recordedPath(vendor, name)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(exchange, null, 2)}\n`)
  return file
}

export interface ExchangeLibrary<TName extends string> {
  readonly names: readonly TName[]
  readonly get: (name: TName) => Exchange
  /** The names that still have no recording. */
  readonly unrecorded: () => readonly TName[]
}

/** The recording of each name when there is one, else its handwritten stand-in. */
export function exchangeLibrary<TName extends string>(
  vendor: string,
  handwritten: Readonly<Record<TName, HandwrittenExchange>>,
): ExchangeLibrary<TName> {
  const names = Object.keys(handwritten) as TName[]
  const get = (name: TName): Exchange => {
    const file = recordedPath(vendor, name)
    if (existsSync(file)) {
      return exchangeSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
    }
    return {
      meta: { source: 'handwritten', recordedAt: null },
      ...handwritten[name],
    }
  }
  return {
    names,
    get,
    unrecorded: () => names.filter((n) => !existsSync(recordedPath(vendor, n))),
  }
}

/**
 * Does `actual` have the same JSON shape as `expected`? Same keys, same kinds of values; every element of an array
 * must look like one of the recorded elements (a list may hold devices of different kinds).
 */
export function shapeMatches(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return false
    return (
      expected.length === 0 ||
      actual.every((a) => expected.some((e) => shapeMatches(a, e)))
    )
  }
  if (typeof expected === 'object' && expected !== null) {
    if (typeof actual !== 'object' || actual === null) return false
    if (Array.isArray(actual)) return false
    const want = Object.keys(expected).sort()
    const have = Object.keys(actual).sort()
    if (want.join('\u0000') !== have.join('\u0000')) return false
    return want.every((key) =>
      shapeMatches(
        (actual as Record<string, unknown>)[key],
        (expected as Record<string, unknown>)[key],
      ),
    )
  }
  return expected === null ? actual === null : typeof actual === typeof expected
}

/** Does a real path match a recorded one? A `<redacted>` part of the recording stands for any text of one segment. */
export function pathMatches(actual: string, recorded: string): boolean {
  const pattern = recorded
    .split('<redacted>')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]+')
  return new RegExp(`^${pattern}$`).test(actual)
}
