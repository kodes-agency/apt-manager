// The design system gallery (/admin/ui) in Chromium against the production build: both shells load with no CSP
// violation and no console error, nothing overflows sideways at 320, 768, 1024 and 1440 px, axe finds no WCAG 2.2 AA
// problem, and the dialog works from the keyboard. Set UI_SCREENS_DIR to save full-page screenshots there.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import { addSessionCookies, signInOwner } from '../support/owner-session'
import type { CookieJar } from '../support/cookie-jar'

const server = inject('server')
const WIDTHS = [320, 768, 1024, 1440] as const
const HEIGHT = 900
const SHELLS = ['admin', 'guest'] as const
const SCREENS_DIR = process.env.UI_SCREENS_DIR
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

declare global {
  interface Window {
    __cspViolations?: Array<string>
  }
}

interface Visit {
  readonly page: Page
  readonly context: BrowserContext
  readonly errors: Array<string>
}

let browser: Browser
let jar: CookieJar

beforeAll(async () => {
  browser = await chromium.launch()
  jar = await signInOwner(server, '198.51.100.20')
})

afterAll(async () => {
  await browser.close()
})

/** Opens a page with the owner session, recording CSP violations, console errors and page errors. */
async function visit(path: string, width: number): Promise<Visit> {
  const context = await browser.newContext({
    viewport: { width, height: HEIGHT },
  })
  await addSessionCookies(context, server, jar)
  const page = await context.newPage()
  await page.addInitScript(() => {
    window.__cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations?.push(
        `${event.violatedDirective} ${event.blockedURI}`,
      )
    })
  })
  const errors: Array<string> = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  const response = await page.goto(`${server.url}${path}`)
  expect(response?.status()).toBe(200)
  expect(new URL(page.url()).pathname).toBe(new URL(path, server.url).pathname)
  // Hydrated: React has marked <main>.
  await page.waitForFunction(() => {
    const main = document.querySelector('main')
    return (
      main !== null &&
      Object.keys(main).some((key) => key.startsWith('__reactFiber$'))
    )
  })
  await page.evaluate(() => document.fonts.ready)
  return { page, context, errors }
}

interface Overflow {
  readonly pixels: number
  /** Where it starts: elements that stick out inside a parent that does not (empty when nothing overflows). */
  readonly culprits: ReadonlyArray<string>
}

/** How far the page scrolls sideways, and the likely causes. */
async function sidewaysOverflow(page: Page): Promise<Overflow> {
  return page.evaluate(() => {
    const root = document.documentElement
    const limit = root.clientWidth
    const pixels = root.scrollWidth - limit
    if (pixels <= 0) return { pixels: 0, culprits: [] }
    const sticksOut = (element: Element | null) =>
      element !== null && element.getBoundingClientRect().right > limit + 0.5
    const culprits = [...document.querySelectorAll('body *')]
      .filter(
        (element) => sticksOut(element) && !sticksOut(element.parentElement),
      )
      .slice(0, 5)
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`)
    return { pixels, culprits }
  })
}

test('the gallery needs the owner session', async () => {
  const response = await fetch(`${server.url}/admin/ui?shell=guest`, {
    redirect: 'manual',
  })
  expect(response.status).toBe(307)
  expect(response.headers.get('location')).toMatch(/\/admin\/login$/)
})

describe.each(SHELLS)('the %s shell', (shell) => {
  test.each(WIDTHS)(
    'at %i px: no CSP violation, no console error, no sideways scroll',
    async (width) => {
      const { page, context, errors } = await visit(
        `/admin/ui?shell=${shell}&lang=${width === 320 ? 'bg' : 'en'}`,
        width,
      )
      if (SCREENS_DIR) {
        await mkdir(SCREENS_DIR, { recursive: true })
        await page.screenshot({
          path: join(SCREENS_DIR, `gallery-${shell}-${width}.png`),
          fullPage: true,
        })
      }
      expect(await sidewaysOverflow(page)).toEqual({ pixels: 0, culprits: [] })
      expect(await page.evaluate(() => window.__cspViolations ?? [])).toEqual(
        [],
      )
      expect(errors).toEqual([])
      await context.close()
    },
  )

  test('axe finds no WCAG 2.2 AA violation', async () => {
    const { page, context } = await visit(`/admin/ui?shell=${shell}`, 1024)
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    const summary = results.violations.map(
      (violation) =>
        `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    )
    expect(summary).toEqual([])
    await context.close()
  })
})

describe('the pages restyled with the system', () => {
  test.each([
    ['landing', '/'],
    ['sign-in', '/admin/login'],
    ['overview', '/admin'],
    ['security', '/admin/security'],
  ])('%s fits a 320 px phone and a 1024 px screen', async (name, path) => {
    for (const width of [320, 1024]) {
      const { page, context, errors } = await visit(path, width)
      if (SCREENS_DIR) {
        await page.screenshot({
          path: join(SCREENS_DIR, `page-${name}-${width}.png`),
          fullPage: true,
        })
      }
      expect(await sidewaysOverflow(page)).toEqual({ pixels: 0, culprits: [] })
      expect(errors).toEqual([])
      await context.close()
    }
  })
})

describe('keyboard', () => {
  test('the dialog opens from its button, keeps focus inside, closes with Escape and returns focus', async () => {
    const { page, context, errors } = await visit('/admin/ui?shell=guest', 768)
    const opener = page.getByRole('button', { name: 'Remove guest' })
    await opener.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Remove this guest?' })
    await expect.poll(() => dialog.isVisible()).toBe(true)
    // Past the last control the browser may step out to its own toolbar (the body), never to the page behind.
    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press('Tab')
      const focus = await page.evaluate(() => {
        const active = document.activeElement
        if (!active || active === document.body) return 'browser'
        return active.closest('dialog') ? 'dialog' : 'page'
      })
      expect(focus).not.toBe('page')
    }
    await page.keyboard.press('Escape')
    await expect.poll(() => dialog.isVisible()).toBe(false)
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.textContent ?? ''),
      )
      .toBe('Remove guest')
    expect(errors).toEqual([])
    await context.close()
  })

  test('the skip link is the first stop and moves focus to the content', async () => {
    const { page, context } = await visit('/admin/ui?shell=guest', 768)
    await page.keyboard.press('Tab')
    const skip = page.getByRole('link', { name: 'Skip to the content' })
    await expect
      .poll(() => skip.evaluate((el) => el === document.activeElement))
      .toBe(true)
    await page.keyboard.press('Enter')
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id))
      .toBe('main')
    await context.close()
  })
})
