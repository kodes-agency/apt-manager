// Shared set-up of the guest home and access page e2e tests (guest-home-*.e2e.test.ts, guest-access*.e2e.test.ts): the
// browser, the seeded stays and the page helpers. Test support only.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Page } from 'playwright'
import { expect, inject } from 'vitest'
import {
  DOOR_CODE,
  NIGHT_PHONE,
  clearGuestData,
  db,
  putSetting,
  seedGrant,
  seedStandardPoints,
  seedStay,
} from '../support/guest-pages-seed'
import type { SeededStay } from '../support/guest-pages-seed'
import '../support/locator-matchers'
import { captureErrors, hydrated, settled } from '../support/page-helpers'

export const server = inject('server')
export const SCREENS_DIR = process.env.UI_SCREENS_DIR
export const WIDTHS = [320, 1440] as const
export const HEIGHT = 900
export const WCAG_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
]

declare global {
  interface Window {
    __cspViolations?: Array<string>
  }
}

export interface Visit {
  readonly page: Page
  readonly context: BrowserContext
  readonly errors: Array<string>
  readonly status: number
}

export let browser: Browser
export let beforeArrival: SeededStay
export let duringStay: SeededStay
export let changedCode: SeededStay
export let waiting: SeededStay
export let held: SeededStay
export let revoked: SeededStay
export let doorPoint: string

export interface VisitOptions {
  readonly acceptLanguage?: string
  /** Dialogs open without their fade, so axe never measures half-transparent text. */
  readonly reducedMotion?: 'reduce'
  /** The phone's clock starts here (Playwright's fake clock; time then runs on). */
  readonly clockAt?: Date
}

export async function visit(
  path: string,
  width: number,
  options: VisitOptions = {},
): Promise<Visit> {
  const context = await browser.newContext({
    viewport: { width, height: HEIGHT },
    extraHTTPHeaders: options.acceptLanguage
      ? { 'accept-language': options.acceptLanguage }
      : {},
    ...(options.reducedMotion ? { reducedMotion: options.reducedMotion } : {}),
  })
  const page = await context.newPage()
  if (options.clockAt) await page.clock.install({ time: options.clockAt })
  await page.addInitScript(() => {
    window.__cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations?.push(
        `${event.violatedDirective} ${event.blockedURI}`,
      )
    })
  })
  const errors = captureErrors(page, { ignore: /404/ })
  const response = await page.goto(`${server.url}${path}`)
  await hydrated(page)
  return { page, context, errors, status: response?.status() ?? 0 }
}

export async function sidewaysOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )
}

export async function shot(page: Page, name: string): Promise<void> {
  if (!SCREENS_DIR) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await page.screenshot({
    path: join(SCREENS_DIR, `${name}.png`),
    fullPage: true,
  })
}

export async function expectClean(
  { page, errors }: Visit,
  options: { readonly overflow?: boolean } = {},
): Promise<void> {
  if (options.overflow !== false) expect(await sidewaysOverflow(page)).toBe(0)
  expect(await page.evaluate(() => window.__cspViolations ?? [])).toEqual([])
  expect(errors).toEqual([])
}

export async function expectAxeClean(page: Page): Promise<void> {
  await settled(page)
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([])
}

export const pageText = (page: Page) => page.locator('body').innerText()
export const path = (stay: SeededStay, rest = '') => `/s/${stay.token}${rest}`

/** Launches the browser and seeds the stays the tests visit. Call from beforeAll. */
export async function startSuite(): Promise<void> {
  // The Linux headless shell can crash between contexts in these suites. Use the bundled
  // Chromium browser in headless mode there, keeping tracing and every assertion enabled.
  browser = await chromium.launch(
    process.platform === 'linux' ? { channel: 'chromium' } : {},
  )
  await clearGuestData()
  await putSetting('stay.check_in_time', '15:00')
  await putSetting('stay.check_out_time', '11:00')
  await putSetting('contact.emergency_phone', NIGHT_PHONE)
  ;({ door: doorPoint } = await seedStandardPoints())
  beforeArrival = await seedStay({
    arrivalIn: 3,
    departureIn: 5,
    checkedIn: false,
  })
  duringStay = await seedStay({
    arrivalIn: -1,
    departureIn: 2,
    checkedIn: true,
  })
  await seedGrant({
    stayId: duringStay.stayId,
    accessPointId: doorPoint,
    pin: DOOR_CODE,
  })
  changedCode = await seedStay({
    arrivalIn: -1,
    departureIn: 2,
    checkedIn: true,
  })
  const oldGrant = await seedGrant({
    stayId: changedCode.stayId,
    accessPointId: doorPoint,
    pin: '735192',
    status: 'revoked',
    firstShownAt: new Date(Date.now() - 3_600_000),
  })
  await seedGrant({
    stayId: changedCode.stayId,
    accessPointId: doorPoint,
    pin: '264817',
    replacesGrantId: oldGrant,
  })
  waiting = await seedStay({
    arrivalIn: 0,
    departureIn: 2,
    apartmentId: null,
    checkedIn: true,
  })
  held = await seedStay({
    arrivalIn: -1,
    departureIn: 2,
    status: 'cancelled',
    held: true,
  })
  revoked = await seedStay({ arrivalIn: 3, departureIn: 5, revoked: true })
}

/** Closes the browser and clears what the tests seeded. Call from afterAll. */
export async function endSuite(): Promise<void> {
  await browser.close()
  await clearGuestData()
  await db.$client.end()
}
