// Shared set-up of the owner operations page e2e tests (admin-ops*.e2e.test.ts): the browser, the owner session, the page
// helpers and the seeding. Test support only.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Page } from 'playwright'
import { expect, inject } from 'vitest'
import { buildAlert } from '#/modules/alerts'
import type { AlertSubject } from '#/modules/alerts'
import { raiseAlert } from '#/modules/alerts/index.server'
import {
  addGuest,
  getOrCreateCheckIn,
  updateGuest,
} from '#/modules/check-in/index.server'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'
import type { CookieJar } from '../support/cookie-jar'
import { addSessionCookies, signInOwner } from '../support/owner-session'
import { insertStay } from '../support/insert-stay'
import { captureErrors, hydrated } from '../support/page-helpers'

export const server = inject('server')
export const db = drizzle(inject('databaseUrl'))
export const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.from(inject('dataKeyV1'), 'hex') },
})
export const WIDTHS = [320, 1440] as const
export const HEIGHT = 900
export const SCREENS_DIR = process.env.UI_SCREENS_DIR
export const WCAG_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
]
export const A10_ID = '019b0000-0000-7000-8000-000000000a10'
export const LOCKBOX_CODE = '90817'
export const GUEST_FIRST_NAME = 'Lucrezio'
export const GUEST_DOCUMENT = 'YA7654321'

declare global {
  interface Window {
    __cspViolations?: Array<string>
  }
}

export let browser: Browser
export let jar: CookieJar
export interface Visit {
  readonly page: Page
  readonly context: BrowserContext
  readonly errors: Array<string>
}

export async function visit(path: string, width: number): Promise<Visit> {
  const context = await browser.newContext({
    viewport: { width, height: HEIGHT },
    acceptDownloads: true,
  })
  await addSessionCookies(context, server, jar)
  const page = await context.newPage()
  await page.addInitScript(() => {
    window.__cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations?.push(
        `${event.violatedDirective} ${event.blockedURI} ${event.sourceFile}:${event.lineNumber}:${event.columnNumber} ${event.sample}`,
      )
    })
  })
  const errors = captureErrors(page)
  const response = await page.goto(`${server.url}${path}`)
  expect(response?.status()).toBe(200)
  expect(new URL(page.url()).pathname).toBe(path)
  await hydrated(page)
  return { page, context, errors }
}

export async function sidewaysPixels(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.documentElement
    return Math.max(0, root.scrollWidth - root.clientWidth)
  })
}

export async function shoot(page: Page, name: string): Promise<void> {
  if (!SCREENS_DIR) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await page.screenshot({
    path: join(SCREENS_DIR, `${name}.png`),
    fullPage: true,
  })
}

/** The checks every page of this file passes at every width. */
export async function expectClean(v: Visit, name: string): Promise<void> {
  await shoot(v.page, name)
  expect(await sidewaysPixels(v.page)).toBe(0)
  expect(await v.page.evaluate(() => window.__cspViolations ?? [])).toEqual([])
  const axe = await new AxeBuilder({ page: v.page })
    .withTags(WCAG_TAGS)
    .analyze()
  expect(
    axe.violations.map(
      (violation) =>
        `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([])
  expect(v.errors).toEqual([])
}

export async function putSetting(key: string, value: unknown): Promise<void> {
  await db.execute(sql`
    insert into setting (key, value) values (${key}, ${JSON.stringify(value)}::jsonb)
    on conflict (key) do update set value = excluded.value`)
}

export async function resetOps(): Promise<void> {
  // A phone status request can finish after the browser context closes.
  // Match its lock order (registry, then alerts) during test cleanup.
  await db.execute(
    sql`truncate integration_state, alert, registration, registration_batch, guest, check_in, stay, access_point,
      audit_log, setting cascade`,
  )
}

export async function raise(subject: AlertSubject, at: Date) {
  const built = buildAlert(subject, {
    now: at,
    adminOrigin: server.origin,
    linkFailureUrgentHours: 72,
  })
  if (!built.ok) throw new Error('test alert refused')
  return (await raiseAlert(db, built.value, at)).alert
}

export let bookingId = 0

/** A confirmed A10 stay that arrived yesterday, with one confirmed guest (made up). */
export async function seedReportableStay(): Promise<string> {
  bookingId += 1
  const today = sofiaDateOf(new Date())
  const { id: stayId } = await insertStay(db, {
    beds24BookingId: bookingId,
    arrivalOn: addDays(today, -1),
    departureOn: addDays(today, 2),
  })
  const checkIn = await getOrCreateCheckIn(db, stayId, { locale: 'en' })
  const guest = await addGuest(db, cipher, checkIn, {
    isLead: true,
    entryMethod: 'typed',
    identity: {
      firstName: GUEST_FIRST_NAME,
      lastName: 'Esempiano',
      birthDate: '1979-06-15',
      sex: 'M',
      citizenship: 'IT',
      documentType: 'PAS',
      documentNumber: GUEST_DOCUMENT,
      documentCountry: 'IT',
      documentIssuedOn: '2019-09-09',
    },
    arrivalOn: null,
    departureOn: null,
  })
  await updateGuest(
    db,
    cipher,
    { stayId, guestId: guest.id },
    { status: 'confirmed' },
  )
  return stayId
}

/**
 * Launches the browser and signs the owner in. Call from beforeAll. Each test file passes its own start for the booking
 * ids (test/support/e2e-booking-ids.ts) and its own client address, because the files share one database and one
 * server.
 */
export async function startSuite(
  firstBookingId: number,
  ownerAddress: string,
): Promise<void> {
  bookingId = firstBookingId
  browser = await chromium.launch()
  jar = await signInOwner(server, ownerAddress)
}

/** Closes the browser and the database connection. Call from afterAll. */
export async function endSuite(): Promise<void> {
  await browser.close()
  await db.$client.end()
}
