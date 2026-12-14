// Shared set-up of the check-in page e2e tests (guest-check-in*.e2e.test.ts): the fake guests, the browser, the stay and link
// seeding and the page helpers. Test support only.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Locator, Page } from 'playwright'
import { expect, inject } from 'vitest'
import { issueLink } from '#/modules/guest-links'
import { insertLink } from '#/modules/guest-links/index.server'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'
import { insertStay } from '../support/insert-stay'
import { captureErrors, hydrated, settled } from '../support/page-helpers'

export const server = inject('server')
export const db = drizzle(inject('databaseUrl'))
export const cipher = createFieldCipher(
  keyRingFromEnv({ DATA_KEY_V1: inject('dataKeyV1') }),
)
export const SCREENS_DIR = process.env.UI_SCREENS_DIR
export const WCAG_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
]
export const RULES = {
  version: 4,
  text: {
    en: 'Quiet hours start at 22:00.\n\nPlease leave the keys inside.',
    bg: 'Тихите часове започват в 22:00.\n\nМоля, оставете ключовете вътре.',
  },
}
export const TODAY = sofiaDateOf(new Date())
export const ARRIVAL = addDays(TODAY, 1)
export const DEPARTURE = addDays(TODAY, 4)
export const MIDDLE = addDays(TODAY, 2)

// Made-up values: none belongs to a real person or document.
export const FAKE_DE = {
  firstName: 'Testa',
  lastName: 'Beispiel',
  birthDate: '1990-05-17',
  documentNumber: 'XX0000000',
  documentIssuedOn: '2021-03-04',
}
export const FAKE_BG = {
  firstName: 'Тест',
  middleName: 'Пробов',
  lastName: 'Примеров',
  birthDate: '1985-03-07',
  egn: '0000000000',
  documentNumber: 'XX1111111',
  documentIssuedOn: '2020-05-01',
}
export const FAKE_LATE = {
  firstName: 'Otto',
  lastName: 'Muster',
  birthDate: '1992-01-02',
  documentNumber: 'XX2222222',
  documentIssuedOn: '2022-02-02',
}

declare global {
  interface Window {
    __cspViolations?: Array<string>
  }
}

export interface Visit {
  readonly page: Page
  readonly context: BrowserContext
  readonly errors: Array<string>
}

export let browser: Browser
let bookingId = 0
/** A booked stay with a live guest link; returns the link token and the stay id. */
export async function stayWithLink(
  over: { numAdult?: number; numChild?: number } = {},
): Promise<{ stayId: string; token: string }> {
  bookingId += 1
  const { id: stayId } = await insertStay(db, {
    beds24BookingId: bookingId,
    arrivalOn: ARRIVAL,
    departureOn: DEPARTURE,
    numAdult: over.numAdult ?? 2,
    numChild: over.numChild ?? 0,
  })
  const issued = issueLink({
    stayId,
    departureOn: DEPARTURE,
    checkOutAt: null,
    graceDays: 1,
    origin: 'https://stay.example.test',
  })
  if (!issued.ok) throw new Error(issued.error)
  const inserted = await insertLink(
    db,
    cipher,
    issued.value.record,
    issued.value.secret,
  )
  if (!inserted.ok) throw new Error(inserted.error)
  return { stayId, token: issued.value.secret.token }
}

export async function visit(
  path: string,
  width: number,
  expectedStatus = 200,
  /** The browser's locale; it decides the order of a date field's parts. */
  locale = 'en-GB',
): Promise<Visit> {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    locale,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(SHOW_MS)
  await page.addInitScript(() => {
    window.__cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations?.push(
        `${event.violatedDirective} ${event.blockedURI}`,
      )
    })
  })
  const errors = captureErrors(page)
  const response = await page.goto(`${server.url}${path}`)
  expect(response?.status()).toBe(expectedStatus)
  await hydrated(page)
  return { page, context, errors }
}

export async function shot(page: Page, name: string): Promise<void> {
  if (!SCREENS_DIR) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await page.screenshot({
    path: join(SCREENS_DIR, `${name}.png`),
    fullPage: true,
  })
}

/** A field by the start of its label (the label also carries the "required" mark). */
export function labelled(page: Page, name: string): Locator {
  return page.getByLabel(new RegExp(`^${name}`))
}

export async function chooseSex(page: Page, label: string): Promise<void> {
  await page.getByRole('radio', { name: label, exact: true }).check()
}

export async function noSidewaysScroll(page: Page): Promise<void> {
  const pixels = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )
  expect(pixels).toBeLessThanOrEqual(0)
}

/** Playwright's own `expect` is not installed: these poll with vitest's. */
export const SHOW_MS = 10_000
export async function shows(locator: Locator): Promise<void> {
  await expect
    .poll(() => locator.first().isVisible(), { timeout: SHOW_MS })
    .toBe(true)
}
export async function hasCount(locator: Locator, count: number): Promise<void> {
  await expect.poll(() => locator.count(), { timeout: SHOW_MS }).toBe(count)
}
export async function hasValue(locator: Locator, value: string): Promise<void> {
  await expect
    .poll(() => locator.inputValue(), { timeout: SHOW_MS })
    .toBe(value)
}

export async function expectAxeClean(page: Page): Promise<void> {
  await settled(page)
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const summary = results.violations.map(
    (violation) =>
      `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
  )
  expect(summary).toEqual([])
}

export async function expectClean(opened: Visit): Promise<void> {
  expect(
    await opened.page.evaluate(() => window.__cspViolations ?? []),
  ).toEqual([])
  expect(opened.errors).toEqual([])
  await noSidewaysScroll(opened.page)
}

export async function waitForDraftSaved(page: Page): Promise<void> {
  await expect
    .poll(() => page.getByRole('status').allTextContents(), { timeout: 10_000 })
    .toContainEqual(
      expect.stringMatching(/saved on the server|запазена на сървъра/),
    )
}

/** Presses Tab until the focused control has this `name` (or, for a button, this text); a few presses at most. */
export async function tabTo(page: Page, target: string): Promise<void> {
  for (let presses = 0; presses < 30; presses += 1) {
    const isThere = await page.evaluate((wanted) => {
      const active = document.activeElement
      return (
        active?.getAttribute('name') === wanted ||
        (active?.tagName === 'BUTTON' && active.textContent.trim() === wanted)
      )
    }, target)
    if (isThere) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab never reached ${target}`)
}

/** Past the "Before you start" screen, when it is showing (a new check-in opens on it). */
export async function start(page: Page, name = 'Start'): Promise<void> {
  const button = page.getByRole('button', { name, exact: true })
  if ((await button.count()) > 0) await button.click()
}

/** From a card's first screen (about the guest) to its document screen. */
export async function toDocument(page: Page, name = 'Continue'): Promise<void> {
  await page.locator('form').getByRole('button', { name, exact: true }).click()
}

/** Fills the foreign adult card (group eea_ch) the way a guest would, tabbing out of each field. */
export async function fillForeignCard(
  page: Page,
  person: typeof FAKE_DE,
  country = 'DE',
): Promise<void> {
  await start(page)
  await labelled(page, 'Citizenship').selectOption(country)
  await labelled(page, 'First name').fill(person.firstName)
  await labelled(page, 'Last name').fill(person.lastName)
  await labelled(page, 'Date of birth').fill(person.birthDate)
  await chooseSex(page, 'Male')
  await toDocument(page)
  await labelled(page, 'Document type').selectOption('PAS')
  await labelled(page, 'Document number').fill(person.documentNumber)
  await labelled(page, 'Date of issue').fill(person.documentIssuedOn)
  await labelled(page, 'Document number').focus()
}

/** The privacy notice's heading comes before the citizenship field in the page (GDPR Art. 13: before any data). */
export function noticeBeforeCitizenship(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const heading = [...document.querySelectorAll('h3')].find(
      (h) => h.textContent === 'How we use your data',
    )
    const field = document.querySelector('select[name="citizenship"]')
    return (
      heading !== undefined &&
      field !== null &&
      Boolean(
        heading.compareDocumentPosition(field) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      )
    )
  })
}

// Made-up rules: three forbidden, as on most stays, then more of both kinds to fill the list.
export const SIGNS = [
  {
    sign: 'smoking',
    kind: 'forbidden',
    title: { en: 'No smoking inside', bg: 'Не се пуши вътре' },
    detail: {
      en: 'Not in the apartment or on the stairs. The balcony is fine.',
      bg: 'Нито в апартамента, нито на стълбите. На балкона може.',
    },
  },
  {
    sign: 'party',
    kind: 'forbidden',
    title: { en: 'No parties', bg: 'Без партита' },
    detail: {
      en: 'No events or loud music. Quiet from 22:00 to 08:00.',
      bg: 'Без събирания и силна музика. Тишина от 22:00 до 08:00.',
    },
  },
  {
    sign: 'shoes',
    kind: 'forbidden',
    title: { en: 'No shoes inside', bg: 'Без обувки вътре' },
    detail: {
      en: 'Please leave them by the door. Slippers are in the hall.',
      bg: 'Оставете ги до вратата. В коридора има чехли.',
    },
  },
  {
    sign: 'pets',
    kind: 'forbidden',
    title: { en: 'No pets', bg: 'Без домашни любимци' },
    detail: { en: '', bg: '' },
  },
  {
    sign: 'flame',
    kind: 'forbidden',
    title: { en: 'No candles', bg: 'Без свещи' },
    detail: { en: 'Or any open flame.', bg: 'Нито открит огън.' },
  },
  {
    sign: 'quiet',
    kind: 'asked',
    title: { en: 'Quiet after 22:00', bg: 'Тишина след 22:00' },
    detail: { en: '', bg: '' },
  },
  {
    sign: 'rubbish',
    kind: 'asked',
    title: { en: 'Sort the rubbish', bg: 'Разделяйте отпадъците' },
    detail: { en: 'The bins are in the yard.', bg: 'Кофите са в двора.' },
  },
  {
    sign: 'key',
    kind: 'asked',
    title: { en: 'Leave the keys inside', bg: 'Оставете ключовете вътре' },
    detail: { en: 'When you check out.', bg: 'Когато си тръгвате.' },
  },
] as const
export const SIGNS_VERSION = 5

export const WORDS = {
  en: {
    start: 'Start',
    male: 'Male',
    next: 'Continue',
    save: 'Save guest',
    guests: 'Other guests',
    rules: 'House rules',
    full: 'Read the full rules',
    version: `Version ${SIGNS_VERSION}`,
    close: 'Back to check-in',
    accept: 'I have read the house rules and I accept them',
    lastParagraph: 'Please leave the keys inside.',
  },
  bg: {
    start: 'Започнете',
    male: 'Мъж',
    next: 'Напред',
    save: 'Запази госта',
    guests: 'Други гости',
    rules: 'Правила за дома',
    full: 'Прочетете всички правила',
    version: `Версия ${SIGNS_VERSION}`,
    close: 'Назад към регистрацията',
    accept: 'Прочетох правилата за дома и ги приемам',
    lastParagraph: 'Моля, оставете ключовете вътре.',
  },
} as const

export const KIND_WORDS = {
  en: { forbidden: 'Not allowed', asked: 'Please' },
  bg: { forbidden: 'Не е позволено', asked: 'Молим' },
} as const

export async function putRules(value: unknown): Promise<void> {
  await db.execute(sql`
    update setting set value = ${JSON.stringify(value)}::jsonb where key = 'checkin.house_rules'`)
}

/** Fills the lead guest's card by field name (the same in both languages) and stops on the house rules step. */
export async function reachRules(page: Page, lang: 'en' | 'bg'): Promise<void> {
  const w = WORDS[lang]
  await start(page, w.start)
  await page.locator('select[name="citizenship"]').selectOption('DE')
  await page.locator('input[name="firstName"]').fill(FAKE_DE.firstName)
  await page.locator('input[name="lastName"]').fill(FAKE_DE.lastName)
  await page.locator('input[name="birthDate"]').fill(FAKE_DE.birthDate)
  await chooseSex(page, w.male)
  await toDocument(page, w.next)
  await page.locator('select[name="documentType"]').selectOption('PAS')
  await page
    .locator('input[name="documentNumber"]')
    .fill(FAKE_DE.documentNumber)
  await page
    .locator('input[name="documentIssuedOn"]')
    .fill(FAKE_DE.documentIssuedOn)
  await page.getByRole('button', { name: w.save }).click()
  await shows(page.getByRole('heading', { level: 2, name: w.guests }))
  await page.getByRole('button', { name: w.next }).click()
  await shows(page.getByRole('heading', { level: 2, name: w.rules }))
}

/**
 * Launches the browser and writes the settings the check-in page reads. Call from beforeAll. Each test file passes its
 * own start for the booking ids (test/support/e2e-booking-ids.ts), because the files share one database.
 */
export async function startSuite(firstBookingId: number): Promise<void> {
  bookingId = firstBookingId
  browser = await chromium.launch()
  for (const [key, value] of [
    ['checkin.house_rules', RULES],
    ['stay.check_in_time', '15:00'],
    ['stay.check_out_time', '11:00'],
  ] as const) {
    await db.execute(sql`
      insert into setting (key, value) values (${key}, ${JSON.stringify(value)}::jsonb)
      on conflict (key) do update set value = excluded.value`)
  }
}

/** Closes the browser and the database connection. Call from afterAll. */
export async function endSuite(): Promise<void> {
  await browser.close()
  await db.$client.end()
}
