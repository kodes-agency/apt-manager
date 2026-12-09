// The guest's whole path on one seeded stay, in Chromium against the production build, at four widths (roadmap 1.12):
// open the link, the home page before check-in, check-in (lead guest typed), home after check-in, the access page with
// the door code, and "Code not working?". At each step: no sideways scroll, no CSP violation, no console error, axe
// (WCAG 2.2 AA, reduced motion) and the step's heading. The link token appears in no request URL except the page path
// /s/<token> itself, so the server function calls never put it in a query string (and so in HTTP logs). Only made-up
// people. Set UI_SCREENS_DIR to save one screenshot per width and step.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import {
  DOOR_CODE,
  ENTRANCE_TEXT,
  NIGHT_PHONE,
  clearGuestData,
  db,
  inDays,
  putSetting,
  seedGrant,
  seedStandardPoints,
  seedStay,
} from '../support/guest-pages-seed'
import '../support/locator-matchers'
import { sofiaWallTime } from '#/shared/sofia-time'

const server = inject('server')
const SCREENS_DIR = process.env.UI_SCREENS_DIR
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
] as const
const RULES = {
  version: 4,
  text: {
    en: 'Quiet hours start at 22:00.\n\nPlease leave the keys inside.',
    bg: 'Тихите часове започват в 22:00.\n\nМоля, оставете ключовете вътре.',
  },
}
// Made-up values: none belongs to a real person or document.
const LEAD = {
  firstName: 'Testa',
  lastName: 'Beispiel',
  birthDate: '1990-05-17',
  documentNumber: 'XX0000000',
  documentIssuedOn: '2021-03-04',
}

declare global {
  interface Window {
    __cspViolations?: Array<string>
  }
}

interface Visit {
  readonly page: Page
  readonly context: BrowserContext
  readonly errors: Array<string>
  /** Every request URL the page made, in order. */
  readonly requests: Array<string>
}

let browser: Browser
let doorPoint: string

beforeAll(async () => {
  browser = await chromium.launch()
  await clearGuestData()
  await putSetting('checkin.house_rules', RULES)
  await putSetting('stay.check_in_time', '15:00')
  await putSetting('stay.check_out_time', '11:00')
  await putSetting('contact.emergency_phone', NIGHT_PHONE)
  ;({ door: doorPoint } = await seedStandardPoints())
})

afterAll(async () => {
  await browser.close()
  await clearGuestData()
  await db.$client.end()
})

/** Reduced motion, so a dialog never fades while axe reads its colours; `clockAt` starts the phone's clock there. */
async function visit(
  address: string,
  viewport: { width: number; height: number },
  clockAt?: Date,
): Promise<Visit> {
  const context = await browser.newContext({
    viewport,
    locale: 'en-GB',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  if (clockAt) await page.clock.install({ time: clockAt })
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
  const requests: Array<string> = []
  context.on('request', (request) => requests.push(request.url()))
  const response = await page.goto(`${server.url}${address}`)
  expect(response?.status()).toBe(200)
  await hydrated(page)
  return { page, context, errors, requests }
}

/**
 * The request URLs that carry the token anywhere but the page path /s/<token>: in a server function's query string,
 * for example, it would reach the HTTP logs of every proxy on the way.
 */
function tokenOutsidePagePath(
  requests: readonly string[],
  token: string,
): string[] {
  const pagePath = `/s/${token}`
  return requests.filter((raw) => {
    const url = new URL(raw)
    const onPage =
      url.pathname === pagePath || url.pathname.startsWith(`${pagePath}/`)
    const rest = onPage
      ? url.search + url.hash
      : url.pathname + url.search + url.hash
    return rest.includes(token) || rest.includes(encodeURIComponent(token))
  })
}

/** React has marked <main>: clicks and typing are handled. */
async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const main = document.querySelector('main')
    return (
      main !== null &&
      Object.keys(main).some((key) => key.startsWith('__reactFiber$'))
    )
  })
  await page.evaluate(() => document.fonts.ready)
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SCREENS_DIR) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await page.screenshot({
    path: join(SCREENS_DIR, `${name}.png`),
    fullPage: true,
  })
}

/** Waits until no animation runs: axe would read half-way colours. */
async function settled(page: Page): Promise<void> {
  // allSettled: an animation cancelled part-way (a transition interrupted by the next state) rejects `finished`.
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((a) => a.finished)),
  )
}

/** The checks every step of the journey passes. */
async function expectStepClean(opened: Visit): Promise<void> {
  const { page, errors } = opened
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
  expect(await page.evaluate(() => window.__cspViolations ?? [])).toEqual([])
  expect(errors).toEqual([])
  await settled(page)
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([])
}

describe.each(VIEWPORTS)(
  'the guest journey at $width x $height',
  (viewport) => {
    test('link, home, check-in, home, access code, "Code not working?"', async () => {
      const tag = `${viewport.width}`
      const stay = await seedStay({ arrivalIn: 0, departureIn: 2 })
      await db.execute(
        sql`update stay set num_adult = 2 where id = ${stay.stayId}`,
      )
      const base = `/s/${stay.token}`

      // 1-2. Open the link: the home page before check-in shows the next step and the directions, never a code.
      const home = await visit(base, viewport)
      const { page } = home
      await expect(
        page.getByRole('heading', { level: 1, name: /Welcome/ }),
      ).toBeVisible()
      await expect(
        page.getByRole('link', { name: 'Start check-in' }).first(),
      ).toBeVisible()
      const before = await page.locator('body').innerText()
      expect(before).toContain(ENTRANCE_TEXT.en)
      expect(before).not.toContain(DOOR_CODE)
      await shot(page, `journey/${tag}-1-home-before`)
      await expectStepClean(home)

      // 3. Check-in: notice, lead guest typed, save, house rules, tell the others, submit.
      await page.getByRole('link', { name: 'Start check-in' }).first().click()
      await page.waitForURL(/\/check-in/)
      await hydrated(page)
      await expect(
        page.getByRole('heading', { level: 1, name: 'Online check-in' }),
      ).toBeVisible()
      await expect(
        page.getByRole('heading', { level: 3, name: 'How we use your data' }),
      ).toBeVisible()
      await shot(page, `journey/${tag}-2-check-in-notice`)
      await expectStepClean(home)

      await page.getByRole('button', { name: 'Start', exact: true }).click()
      await page.getByLabel(/^Citizenship/).selectOption('DE')
      await page.getByLabel(/^First name/).fill(LEAD.firstName)
      await page.getByLabel(/^Last name/).fill(LEAD.lastName)
      await page.getByLabel(/^Date of birth/).fill(LEAD.birthDate)
      await page.getByRole('radio', { name: 'Male', exact: true }).check()
      await page
        .locator('form')
        .getByRole('button', { name: 'Continue', exact: true })
        .click()
      await page.getByLabel(/^Document type/).selectOption('PAS')
      await page.getByLabel(/^Document number/).fill(LEAD.documentNumber)
      await page.getByLabel(/^Date of issue/).fill(LEAD.documentIssuedOn)
      await page.getByLabel(/^Document number/).focus()
      await expect
        .poll(() => page.getByRole('status').allTextContents())
        .toContainEqual(expect.stringMatching(/saved on the server/))
      await shot(page, `journey/${tag}-3-check-in-card`)
      await expectStepClean(home)

      await page.getByRole('button', { name: 'Save guest' }).click()
      await expect(
        page.getByRole('heading', { level: 2, name: 'Other guests' }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Continue' }).click()
      await expect(
        page.getByRole('heading', { level: 2, name: 'House rules' }),
      ).toBeVisible()
      await shot(page, `journey/${tag}-4-house-rules`)
      await expectStepClean(home)
      await page
        .getByLabel('I have read the house rules and I accept them')
        .check()
      await page.getByRole('button', { name: 'Continue' }).click()
      await page
        .getByLabel('I have told the other guests about this notice')
        .check()
      await page.getByRole('button', { name: 'Continue' }).click()
      await expect(
        page.getByRole('heading', { level: 2, name: 'Review and submit' }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Submit check-in' }).click()
      await expect(page.getByText('Check-in complete').first()).toBeVisible()
      await shot(page, `journey/${tag}-5-check-in-done`)
      await expectStepClean(home)

      // 4. Home after check-in: the way back works and the stay is shown as checked in.
      await page.getByRole('link', { name: 'Back to your stay' }).click()
      await page.waitForURL((url) => url.pathname === base)
      await hydrated(page)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      expect(await page.locator('body').innerText()).not.toContain(
        'Start check-in',
      )
      await shot(page, `journey/${tag}-6-home-after`)
      await expectStepClean(home)
      // The check-in and the way home were client navigations: the pages loaded their data by server function calls.
      expect(home.requests.some((u) => u.includes('/_serverFn/'))).toBe(true)
      expect(tokenOutsidePagePath(home.requests, stay.token)).toEqual([])
      await home.context.close()

      // 5. The access page with the door code. The phone's clock stands at 16:00 on the arrival day, after check-in time.
      await seedGrant({
        stayId: stay.stayId,
        accessPointId: doorPoint,
        pin: DOOR_CODE,
      })
      const afternoon = new Date(sofiaWallTime(inDays(0), '16:00'))
      const access = await visit(`${base}/access`, viewport, afternoon)
      await expect(
        access.page.getByRole('heading', { level: 1, name: 'Access' }),
      ).toBeVisible()
      await expect(
        access.page.locator('.ui-door-code__groups').first(),
      ).toBeVisible()
      const digits = await access.page
        .locator('.ui-door-code__groups')
        .first()
        .innerText()
      expect(digits.replace(/\s+/g, '')).toBe(DOOR_CODE)
      await shot(access.page, `journey/${tag}-7-access-code`)
      await expectStepClean(access)

      // 6. "Code not working?" opens with the night contact.
      await access.page
        .getByRole('button', { name: 'Code not working?' })
        .click()
      const dialog = access.page.getByRole('dialog')
      await expect(dialog.getByText(NIGHT_PHONE)).toBeVisible()
      await shot(access.page, `journey/${tag}-8-code-not-working`)
      await expectStepClean(access)
      expect(tokenOutsidePagePath(access.requests, stay.token)).toEqual([])
      await access.context.close()
    })
  },
)
