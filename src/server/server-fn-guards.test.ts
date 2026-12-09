// Every server function is reachable from the browser by its id, so each one must carry its guard. This reads the
// source (no build) and fails when a function is added without one: admin functions need the admin auth middleware,
// guest functions must open the guest link first, and the few public ones are listed with a reason in
// test/support/server-fn-scan.ts. The e2e twin (test/e2e/server-fn-guards-all.e2e.test.ts) calls them over HTTP.
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, test } from 'vitest'
import {
  PUBLIC_SERVER_FNS,
  findGuardProblems,
  scanServerFns,
  scanSource,
} from '../../test/support/server-fn-scan'
import type { ScanResult } from '../../test/support/server-fn-scan'

const ROOT = new URL('../../', import.meta.url).pathname

describe('server functions in the source', () => {
  const scan = scanServerFns(ROOT)

  test('every one is guarded or listed as public', () => {
    expect(findGuardProblems(scan)).toEqual([])
  })

  test('finds the functions it is meant to guard', () => {
    const count = (dir: string) =>
      scan.functions.filter((fn) => fn.file.startsWith(dir)).length
    // A scan that found nothing would pass the check above; these floors catch a broken scan.
    expect(count('src/server/admin/')).toBeGreaterThan(40)
    expect(count('src/server/guest/')).toBeGreaterThan(10)
    expect(scan.functions.map((fn) => fn.name)).toContain('getOwnerStatus')
  })

  test('every public entry says why', () => {
    for (const entry of PUBLIC_SERVER_FNS)
      expect(entry.reason.length).toBeGreaterThan(30)
  })
})

describe('the check catches a missing guard', () => {
  const check = (file: string, text: string, scan?: Partial<ScanResult>) =>
    findGuardProblems({ ...scanSource(file, text), ...scan })

  const ADMIN_IMPORT = `
    import { createServerFn } from '@tanstack/react-start'
    import { adminAuth } from '#/platform/auth/admin-auth'`

  test('an admin function with the middleware passes', () => {
    const text = `${ADMIN_IMPORT}
      export const listThings = createServerFn({ method: 'GET' })
        .middleware([adminAuth])
        .handler(() => [])`
    expect(
      check('src/server/admin/things.ts', text).filter(
        (p) => !p.startsWith('PUBLIC_SERVER_FNS'),
      ),
    ).toEqual([])
  })

  test('an admin function without the middleware is reported', () => {
    const text = `${ADMIN_IMPORT}
      export const listThings = createServerFn({ method: 'GET' })
        .handler(() => [])`
    expect(check('src/server/admin/things.ts', text).join('\n')).toContain(
      'admin function listThings lacks',
    )
  })

  test('a middleware listed after the handler does not count', () => {
    const text = `${ADMIN_IMPORT}
      export const listThings = createServerFn({ method: 'GET' })
        .handler(() => [])
        .middleware([adminAuth])`
    expect(check('src/server/admin/things.ts', text).join('\n')).toContain(
      'listThings lacks',
    )
  })

  test('a look-alike middleware of the same name does not count', () => {
    const text = `
      import { createServerFn } from '@tanstack/react-start'
      const adminAuth = { fake: true }
      export const listThings = createServerFn({ method: 'GET' })
        .middleware([adminAuth])
        .handler(() => [])`
    expect(check('src/server/admin/things.ts', text).join('\n')).toContain(
      'listThings lacks',
    )
  })

  const GUEST_IMPORT = `
    import { createServerFn } from '@tanstack/react-start'
    import { guestTokenInput, openLinkForRequest } from './open-link'`

  test('a guest function that opens the link passes, directly or through a helper', () => {
    const text = `${GUEST_IMPORT}
      async function withStay(token, run) {
        const opened = await openLinkForRequest(getServices(), token)
        return opened.kind === 'ok' ? run(opened.stayId) : null
      }
      export const direct = createServerFn({ method: 'GET' })
        .validator(guestTokenInput)
        .handler(async ({ data }) => openLinkForRequest(getServices(), data.token))
      export const viaHelper = createServerFn({ method: 'POST' })
        .validator(guestTokenInput)
        .handler(({ data }) => withStay(data.token, () => 1))`
    expect(
      check('src/server/guest/things.ts', text).filter(
        (p) => !p.startsWith('PUBLIC_SERVER_FNS'),
      ),
    ).toEqual([])
  })

  test('a guest function that never opens the link is reported', () => {
    const text = `${GUEST_IMPORT}
      export const leaky = createServerFn({ method: 'GET' })
        .validator(guestTokenInput)
        .handler(({ data }) => loadEverything(data.token))`
    expect(check('src/server/guest/things.ts', text).join('\n')).toContain(
      'guest function leaky does not reach openLinkForRequest',
    )
  })

  test('a helper that does not open the link does not count', () => {
    const text = `${GUEST_IMPORT}
      async function withStay(token, run) { return run(token) }
      export const leaky = createServerFn({ method: 'POST' })
        .validator(guestTokenInput)
        .handler(({ data }) => withStay(data.token, () => 1))`
    expect(check('src/server/guest/things.ts', text).join('\n')).toContain(
      'leaky does not reach',
    )
  })

  test('a function outside the admin and guest folders is in no category', () => {
    const text = `${ADMIN_IMPORT}
      export const sneaky = createServerFn({ method: 'GET' })
        .middleware([adminAuth])
        .handler(() => 1)`
    expect(check('src/routes/sneaky.ts', text).join('\n')).toContain(
      'sneaky is in no category',
    )
  })

  test('a public entry matches by name and file', () => {
    const text = `
      import { createServerFn } from '@tanstack/react-start'
      export const getOwnerStatus = createServerFn({ method: 'GET' }).handler(() => 1)`
    expect(check('src/server/admin/other.ts', text).join('\n')).toContain(
      'lacks .middleware',
    )
  })

  test('a function made inside another function is reported', () => {
    const text = `
      import { createServerFn } from '@tanstack/react-start'
      export function adminFn() {
        return createServerFn({ method: 'GET' }).handler(() => 1)
      }`
    expect(check('src/server/admin/factory.ts', text).join('\n')).toContain(
      'createServerFn is used outside',
    )
  })

  test('a stale public entry is reported', () => {
    const problems = findGuardProblems({ functions: [], strayUses: [] })
    expect(problems).toHaveLength(PUBLIC_SERVER_FNS.length)
    expect(problems.join('\n')).toContain('lists getOwnerStatus')
  })
})

describe('the container rule names the server function files and only those', () => {
  // The dependency rule that lets only the edges call getServices() lists server function files by a path pattern.
  // A helper in the same folder must not match it (it would be free to fetch the container itself), and a new
  // server function file must (or its own getServices() call would be flagged for no reason).
  const config = createRequire(import.meta.url)(
    '../../.dependency-cruiser.cjs',
  ) as {
    forbidden: Array<{ name: string; from: { pathNot?: string[] } }>
  }
  const rule = config.forbidden.find(
    (r) => r.name === 'composition-root-only-at-the-edges',
  )
  const serverFnPattern = new RegExp(
    rule?.from.pathNot?.find((p) => p.includes('src/server')) ?? '$^',
  )
  const scan = scanServerFns(ROOT)
  const withFunctions = new Set(scan.functions.map((fn) => fn.file))

  const sourceFiles = ['admin', 'guest'].flatMap((area) =>
    readdirSync(new URL(`../../src/server/${area}/`, import.meta.url))
      .filter((name) => name.endsWith('.ts') && !/\.test\.ts$/.test(name))
      .filter((name) => !name.endsWith('-work.ts'))
      .map((name) => `src/server/${area}/${name}`),
  )

  test('a file with a server function matches, and a helper does not', () => {
    const wrong = sourceFiles.filter(
      (file) => serverFnPattern.test(file) !== withFunctions.has(file),
    )
    expect(wrong).toEqual([])
  })

  test('work files never match', () => {
    expect(serverFnPattern.test('src/server/guest/problems-work.ts')).toBe(
      false,
    )
  })
})
