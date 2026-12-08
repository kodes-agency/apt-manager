// Zod and the Content-Security-Policy (src/platform/zod-jitless.ts, src/router.tsx). The page policy has no
// 'unsafe-eval', and zod probes `new Function('')` when it builds its first z.object unless jitless is already on.
// Server functions' validators and the routes' search schemas build such objects while the browser bundle loads, so
// if the jitless switch ever runs after them (an import moved, a new entry file) the probe returns on every page.
// Seen two ways: `securitypolicyviolation` events and a count of the Function('') calls themselves, which also
// catches the probe in a browser that would not report it.
import { chromium } from 'playwright'
import type { Browser } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import { addSessionCookies, signInOwner } from '../support/owner-session'
import type { CookieJar } from '../support/cookie-jar'

const server = inject('server')

declare global {
  interface Window {
    __cspViolations?: Array<string>
    __evalProbes?: number
  }
}

// Every page here loads zod (a route search schema, server function validators) in the browser bundle.
const ZOD_PAGES = [
  '/admin',
  '/admin/alerts',
  '/admin/settings',
  '/admin/esti',
  '/s/not-a-link',
] as const

let browser: Browser
let jar: CookieJar

beforeAll(async () => {
  browser = await chromium.launch()
  jar = await signInOwner(server, '198.51.100.23')
})

afterAll(async () => {
  await browser.close()
})

describe('pages whose bundle holds zod validators', () => {
  test.each(ZOD_PAGES)(
    '%s: no CSP violation and no Function() probe',
    async (path) => {
      const context = await browser.newContext()
      await addSessionCookies(context, server, jar)
      const page = await context.newPage()
      await page.addInitScript(() => {
        window.__cspViolations = []
        window.__evalProbes = 0
        document.addEventListener('securitypolicyviolation', (event) => {
          window.__cspViolations?.push(
            `${event.violatedDirective} ${event.sourceFile}:${event.lineNumber}`,
          )
        })
        const NativeFunction = window.Function
        window.Function = new Proxy(NativeFunction, {
          construct(target, args: Array<unknown>) {
            window.__evalProbes = (window.__evalProbes ?? 0) + 1
            return Reflect.construct(target, args) as object
          },
          apply(target, thisArg, args: Array<unknown>) {
            window.__evalProbes = (window.__evalProbes ?? 0) + 1
            return Reflect.apply(target, thisArg, args) as unknown
          },
        })
      })
      const response = await page.goto(`${server.url}${path}`)
      expect(response?.status()).toBeLessThan(500)
      await page.waitForFunction(() => {
        const main = document.querySelector('main')
        return (
          main !== null &&
          Object.keys(main).some((key) => key.startsWith('__reactFiber$'))
        )
      })
      // Lazy route chunks and server function modules load after hydration; let the network go quiet.
      await page.waitForLoadState('networkidle')
      expect(await page.evaluate(() => window.__cspViolations)).toEqual([])
      expect(await page.evaluate(() => window.__evalProbes)).toBe(0)
      await context.close()
    },
  )
})
