// Every server function is reachable from the browser by its id, so each one must carry its guard. This reads the
// source (no build) and fails when a function is added without one: admin functions need the admin auth middleware,
// guest functions must open the guest link first (and be POST), and the few public ones are listed with a reason in
// test/support/server-fn-scan.ts. The e2e twin (test/e2e/server-fn-guards-all.e2e.test.ts) calls them over HTTP.
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, test } from 'vitest'
import {
  HANDLER_ROUTES,
  PUBLIC_SERVER_FNS,
  definesHandlerRoute,
  findGuardProblems,
  findHandlerRouteProblems,
  scanHandlerRoutes,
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

  test('every guest function is POST, so the link token travels in the body and never in a logged URL', () => {
    const getters = scan.functions
      .filter((fn) => fn.file.startsWith('src/server/guest/'))
      .filter((fn) => fn.method !== 'POST')
      .map((fn) => fn.name)
    expect(getters).toEqual([])
  })

  test('every public entry says why', () => {
    for (const entry of PUBLIC_SERVER_FNS)
      expect(entry.reason.length).toBeGreaterThan(30)
  })
})

describe('the check catches a missing guard', () => {
  const check = (file: string, text: string, scan?: Partial<ScanResult>) =>
    findGuardProblems({ ...scanSource(file, text), ...scan })
  // The problems of this one file: the stale-entry reports about the public list are not about it.
  const own = (file: string, text: string) =>
    check(file, text).filter((p) => !p.startsWith('PUBLIC_SERVER_FNS'))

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

  test('a guest guard that is not the real one does not count', () => {
    const text = `
      import { createServerFn } from '@tanstack/react-start'
      import { guestTokenInput } from './open-link'
      async function openLinkForRequest() { return { kind: 'ok' } }
      export const fake = createServerFn({ method: 'GET' })
        .validator(guestTokenInput)
        .handler(({ data }) => openLinkForRequest(data.token))`
    expect(check('src/server/guest/things.ts', text).join('\n')).toContain(
      'guest function fake does not import openLinkForRequest from ./open-link',
    )
  })

  test('a guard imported from another module does not count', () => {
    const text = `
      import { createServerFn } from '@tanstack/react-start'
      import { openLinkForRequest } from '#/somewhere/else'
      export const elsewhere = createServerFn({ method: 'GET' })
        .handler(({ data }) => openLinkForRequest(data.token))`
    expect(check('src/server/guest/things.ts', text).join('\n')).toContain(
      'elsewhere does not import openLinkForRequest',
    )
  })

  test('a guard renamed on import does not count', () => {
    const text = `
      import { createServerFn } from '@tanstack/react-start'
      import { openLinkForRequest as open } from './open-link'
      export const renamed = createServerFn({ method: 'GET' })
        .handler(({ data }) => open(data.token))`
    expect(check('src/server/guest/things.ts', text).join('\n')).toContain(
      'renamed does not import openLinkForRequest',
    )
  })

  test('the real guard imported by its full path counts', () => {
    const text = `
      import { createServerFn } from '@tanstack/react-start'
      import { openLinkForRequest } from '#/server/guest/open-link'
      export const full = createServerFn({ method: 'GET' })
        .handler(({ data }) => openLinkForRequest(getServices(), data.token))`
    expect(own('src/server/guest/things.ts', text)).toEqual([])
  })

  test('a guest function that does work before the guard is reported', () => {
    const text = `${GUEST_IMPORT}
      export const early = createServerFn({ method: 'POST' })
        .validator(guestTokenInput)
        .handler(async ({ data }) => {
          await services.db.insert(reports).values(data)
          const opened = await openLinkForRequest(getServices(), data.token)
          return opened
        })`
    expect(check('src/server/guest/things.ts', text).join('\n')).toContain(
      'guest function early does work before openLinkForRequest',
    )
  })

  test('reading the services or a header before the guard is not work', () => {
    const text = `${GUEST_IMPORT}
      export const careful = createServerFn({ method: 'GET' })
        .validator(guestTokenInput)
        .handler(async ({ data }) => {
          const language = getRequestHeader('accept-language')
          const services = getServices()
          const opened = await openLinkForRequest(services, data.token)
          return { opened, language }
        })`
    expect(own('src/server/guest/things.ts', text)).toEqual([])
  })

  test('a helper that does work before the guard does not make its callers guarded', () => {
    const text = `${GUEST_IMPORT}
      async function withStay(token, run) {
        await audit(token)
        const opened = await openLinkForRequest(getServices(), token)
        return run(opened)
      }
      export const viaHelper = createServerFn({ method: 'POST' })
        .validator(guestTokenInput)
        .handler(({ data }) => withStay(data.token, () => 1))`
    expect(check('src/server/guest/things.ts', text).join('\n')).toContain(
      'viaHelper does not reach openLinkForRequest',
    )
  })

  test('work inside a callback handed to the guard helper is not work before it', () => {
    const text = `${GUEST_IMPORT}
      async function withStay(token, run) {
        const opened = await openLinkForRequest(getServices(), token)
        return run(opened)
      }
      export const fine = createServerFn({ method: 'POST' })
        .validator(guestTokenInput)
        .handler(async ({ data }) => {
          const later = (id) => loadThings(id)
          return withStay(data.token, later)
        })`
    expect(own('src/server/guest/things.ts', text)).toEqual([])
  })

  test('work started beside the guard, as in Promise.all, is reported: the guard must finish first', () => {
    const text = `${GUEST_IMPORT}
      export const together = createServerFn({ method: 'POST' })
        .validator(guestTokenInput)
        .handler(async ({ data }) => {
          const services = getServices()
          await Promise.all([
            openLinkForRequest(services, data.token),
            deleteEverything(services.db),
          ])
        })`
    expect(check('src/server/guest/things.ts', text).join('\n')).toContain(
      'guest function together does work before openLinkForRequest (deleteEverything)',
    )
  })

  test('work started after an unawaited guard, in a later statement, is reported', () => {
    const text = `${GUEST_IMPORT}
      export const racing = createServerFn({ method: 'POST' })
        .validator(guestTokenInput)
        .handler(async ({ data }) => {
          const opening = openLinkForRequest(getServices(), data.token)
          await deleteEverything()
          return opening
        })`
    expect(check('src/server/guest/things.ts', text).join('\n')).toContain(
      'guest function racing does work before openLinkForRequest (deleteEverything)',
    )
  })

  test('work after an awaited guard in the same statement runs after it and passes', () => {
    const text = `${GUEST_IMPORT}
      export const after = createServerFn({ method: 'GET' })
        .validator(guestTokenInput)
        .handler(async ({ data }) =>
          shape(await openLinkForRequest(getServices(), data.token), loadMore()),
        )`
    expect(own('src/server/guest/things.ts', text)).toEqual([])
  })

  test('reading the input inside the guard call is not work', () => {
    const text = `${GUEST_IMPORT}
      export const trimmed = createServerFn({ method: 'GET' })
        .validator(guestTokenInput)
        .handler(async ({ data }) =>
          openLinkForRequest(getServices(), data.token.trim()),
        )`
    expect(own('src/server/guest/things.ts', text)).toEqual([])
  })

  test('a handler passed by name is followed to its function in the same file', () => {
    const text = `${GUEST_IMPORT}
      async function handle({ data }) {
        const opened = await openLinkForRequest(getServices(), data.token)
        return opened
      }
      const early = async ({ data }) => {
        await audit(data)
        return openLinkForRequest(getServices(), data.token)
      }
      export const named = createServerFn({ method: 'GET' })
        .validator(guestTokenInput)
        .handler(handle)
      export const namedEarly = createServerFn({ method: 'GET' })
        .validator(guestTokenInput)
        .handler(early)`
    const problems = own('src/server/guest/things.ts', text)
    expect(problems).toEqual([
      'src/server/guest/things.ts: guest function namedEarly does work before openLinkForRequest (audit); the guard must come first',
    ])
  })

  test('a handler passed by name that is not a function in the same file is reported as such', () => {
    const text = `${GUEST_IMPORT}
      import { handle } from './elsewhere'
      export const imported = createServerFn({ method: 'GET' })
        .validator(guestTokenInput)
        .handler(handle)`
    expect(own('src/server/guest/things.ts', text).join('\n')).toContain(
      'guest function imported passes its handler by a name this check cannot follow (handle)',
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

  test('a createServerFn imported under another name is still found', () => {
    const text = `
      import { createServerFn as makeFn } from '@tanstack/react-start'
      import { adminAuth } from '#/platform/auth/admin-auth'
      export const renamed = makeFn({ method: 'GET' }).handler(() => 1)`
    const scan = scanSource('src/server/admin/renamed.ts', text)
    expect(scan.functions.map((fn) => fn.name)).toEqual(['renamed'])
    expect(check('src/server/admin/renamed.ts', text).join('\n')).toContain(
      'admin function renamed lacks',
    )
  })

  test('a createServerFn reached through a namespace import is still found', () => {
    const text = `
      import * as Start from '@tanstack/react-start'
      export const spaced = Start.createServerFn({ method: 'POST' }).handler(() => 1)`
    const scan = scanSource('src/server/admin/spaced.ts', text)
    expect(scan.functions.map((fn) => fn.name)).toEqual(['spaced'])
    expect(scan.functions[0]?.method).toBe('POST')
    expect(check('src/server/admin/spaced.ts', text).join('\n')).toContain(
      'admin function spaced lacks',
    )
  })

  test('an aliased or namespaced createServerFn inside a factory is reported', () => {
    const aliased = `
      import { createServerFn as makeFn } from '@tanstack/react-start'
      export function factory() { return makeFn().handler(() => 1) }`
    const spaced = `
      import * as Start from '@tanstack/react-start'
      export function factory() { return Start.createServerFn().handler(() => 1) }`
    expect(scanSource('src/server/admin/a.ts', aliased).strayUses).toHaveLength(
      1,
    )
    expect(scanSource('src/server/admin/b.ts', spaced).strayUses).toHaveLength(
      1,
    )
  })

  test('createServerFn handed around without being called is reported', () => {
    const text = `
      import { createServerFn } from '@tanstack/react-start'
      export const make = createServerFn
      export const hidden = make().handler(() => 1)`
    expect(scanSource('src/server/admin/c.ts', text).strayUses).toHaveLength(1)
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

describe('server routes with handlers of their own', () => {
  test('every one is listed with a reason', () => {
    expect(findHandlerRouteProblems(scanHandlerRoutes(ROOT))).toEqual([])
  })

  test('finds the routes it is meant to list', () => {
    // A scan that found nothing would pass the check above, with every entry reported stale instead; this names them.
    expect(scanHandlerRoutes(ROOT)).toEqual(
      HANDLER_ROUTES.map((entry) => entry.file).sort(),
    )
  })

  test('every entry says why', () => {
    for (const entry of HANDLER_ROUTES)
      expect(entry.reason.length).toBeGreaterThan(30)
  })

  test('a new route with handlers is reported', () => {
    const text = `
      export const Route = createFileRoute('/api/export')({
        server: { handlers: { GET: () => new Response('all the data') } },
      })`
    expect(definesHandlerRoute('src/routes/api/export.ts', text)).toBe(true)
    const problems = findHandlerRouteProblems([
      ...HANDLER_ROUTES.map((entry) => entry.file),
      'src/routes/api/export.ts',
    ])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('src/routes/api/export.ts')
  })

  test('a listed route that lost its handlers is reported', () => {
    expect(findHandlerRouteProblems([])).toHaveLength(HANDLER_ROUTES.length)
  })

  test('a page without handlers is not a handler route', () => {
    const text = `export const Route = createFileRoute('/')({ component: Home })`
    expect(definesHandlerRoute('src/routes/index.tsx', text)).toBe(false)
  })
})
