// The online check-in page (/s/<token>/check-in) in Chromium against the production build: the whole path at 320 px
// and 1440 px, in English and Bulgarian, a late guest, the generic page for a dead link, keyboard, axe (WCAG 2.2 AA),
// CSP violations, console errors and sideways scroll. Only made-up people (obviously fake values). Set UI_SCREENS_DIR
// to save screenshots (they show form fields filled with fake values only).
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Locator, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import { insertLink, issueLink } from '#/modules/guest-links'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'

const server = inject('server')
const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher(
  keyRingFromEnv({ DATA_KEY_V1: inject('dataKeyV1') }),
)
const SCREENS_DIR = process.env.UI_SCREENS_DIR
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
/** Seeded by migration 0005. */
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const RULES = {
  version: 4,
  text: {
    en: 'Quiet hours start at 22:00.\n\nPlease leave the keys inside.',
    bg: 'Тихите часове започват в 22:00.\n\nМоля, оставете ключовете вътре.',
  },
}
const TODAY = sofiaDateOf(new Date())
const ARRIVAL = addDays(TODAY, 1)
const DEPARTURE = addDays(TODAY, 4)
const MIDDLE = addDays(TODAY, 2)

// Made-up values: none belongs to a real person or document.
const FAKE_DE = {
  firstName: 'Testa',
  lastName: 'Beispiel',
  birthDate: '1990-05-17',
  documentNumber: 'XX0000000',
  documentIssuedOn: '2021-03-04',
}
const FAKE_BG = {
  firstName: 'Тест',
  middleName: 'Пробов',
  lastName: 'Примеров',
  birthDate: '1985-03-07',
  egn: '0000000000',
  documentNumber: 'XX1111111',
  documentIssuedOn: '2020-05-01',
}
const FAKE_LATE = {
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

interface Visit {
  readonly page: Page
  readonly context: BrowserContext
  readonly errors: Array<string>
}

let browser: Browser
let bookingId = 71_000_000

beforeAll(async () => {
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
})

afterAll(async () => {
  await browser.close()
  await db.$client.end()
})

/** A booked stay with a live guest link; returns the link token and the stay id. */
async function stayWithLink(
  over: { numAdult?: number; numChild?: number } = {},
): Promise<{ stayId: string; token: string }> {
  const stayId = newId()
  bookingId += 1
  await db.execute(sql`
    insert into stay (id, beds24_booking_id, beds24_room_id, apartment_id, status, beds24_status, channel,
      arrival_on, departure_on, num_adult, num_child, beds24_modified_at, last_synced_at)
    values (${stayId}, ${bookingId}, 761494, ${A10_ID}, 'confirmed', 'confirmed', 'airbnb',
      ${ARRIVAL}, ${DEPARTURE}, ${over.numAdult ?? 2}, ${over.numChild ?? 0}, now(), now())`)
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

async function visit(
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
  const errors: Array<string> = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  const response = await page.goto(`${server.url}${path}`)
  expect(response?.status()).toBe(expectedStatus)
  await hydrated(page)
  return { page, context, errors }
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
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SCREENS_DIR) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await page.screenshot({
    path: join(SCREENS_DIR, `${name}.png`),
    fullPage: true,
  })
}

/** A field by the start of its label (the label also carries the "required" mark). */
function labelled(page: Page, name: string): Locator {
  return page.getByLabel(new RegExp(`^${name}`))
}

async function chooseSex(page: Page, label: string): Promise<void> {
  await page.getByRole('radio', { name: label, exact: true }).check()
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const pixels = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )
  expect(pixels).toBeLessThanOrEqual(0)
}

/** Playwright's own `expect` is not installed: these poll with vitest's. */
const SHOW_MS = 10_000
async function shows(locator: Locator): Promise<void> {
  await expect
    .poll(() => locator.first().isVisible(), { timeout: SHOW_MS })
    .toBe(true)
}
async function hasCount(locator: Locator, count: number): Promise<void> {
  await expect.poll(() => locator.count(), { timeout: SHOW_MS }).toBe(count)
}
async function hasValue(locator: Locator, value: string): Promise<void> {
  await expect
    .poll(() => locator.inputValue(), { timeout: SHOW_MS })
    .toBe(value)
}

async function expectAxeClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const summary = results.violations.map(
    (violation) =>
      `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
  )
  expect(summary).toEqual([])
}

async function expectClean(opened: Visit): Promise<void> {
  expect(
    await opened.page.evaluate(() => window.__cspViolations ?? []),
  ).toEqual([])
  expect(opened.errors).toEqual([])
  await noSidewaysScroll(opened.page)
}

async function waitForDraftSaved(page: Page): Promise<void> {
  await expect
    .poll(() => page.getByRole('status').allTextContents(), { timeout: 10_000 })
    .toContainEqual(
      expect.stringMatching(/saved on the server|запазена на сървъра/),
    )
}

/** Presses Tab until the focused control has this `name` (or, for a button, this text); a few presses at most. */
async function tabTo(page: Page, target: string): Promise<void> {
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

/** Fills the foreign adult card (group eea_ch) the way a guest would, tabbing out of each field. */
async function fillForeignCard(
  page: Page,
  person: typeof FAKE_DE,
  country = 'DE',
): Promise<void> {
  await labelled(page, 'Citizenship').selectOption(country)
  await labelled(page, 'First name').fill(person.firstName)
  await labelled(page, 'Last name').fill(person.lastName)
  await labelled(page, 'Date of birth').fill(person.birthDate)
  await chooseSex(page, 'Male')
  await labelled(page, 'Document type').selectOption('PAS')
  await labelled(page, 'Document number').fill(person.documentNumber)
  await labelled(page, 'Date of issue').fill(person.documentIssuedOn)
  await labelled(page, 'Document number').focus()
}

/** The privacy notice's heading comes before the citizenship field in the page (GDPR Art. 13: before any data). */
function noticeBeforeCitizenship(page: Page): Promise<boolean> {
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

describe('the whole path in English', () => {
  test.each([320, 1440])(
    'a foreign lead guest checks in at %i px, and the details are never shown again',
    async (width) => {
      const { token, stayId } = await stayWithLink()
      const v = await visit(`/s/${token}/check-in?lang=en`, width)
      const { page } = v
      const tag = `check-in-en-${width}`
      await shows(
        page.getByRole('heading', { level: 1, name: 'Online check-in' }),
      )
      await shows(page.getByText('Guests in the booking: 2 adults'))
      // The privacy notice comes before the first field, readable without opening anything (GDPR Art. 13).
      const notice = page.getByRole('heading', {
        level: 3,
        name: 'How we use your data',
      })
      await shows(notice)
      await shows(page.getByText(/The controller is „Ел енд Ди“ ООД/))
      expect(await noticeBeforeCitizenship(page)).toBe(true)
      await page.getByText(/^The full notice/).click()
      await shows(
        page.getByRole('region', {
          name: 'What we keep, why, on what basis and for how long',
        }),
      )
      await shot(page, `${tag}-1-start`)
      await expectAxeClean(page)

      // Citizenship first: nothing else is asked before it.
      await hasCount(page.getByLabel('First name'), 0)
      await labelled(page, 'Citizenship').selectOption('DE')
      await shows(page.getByLabel('First name'))
      await hasCount(page.getByLabel(/ЕГН/), 0)
      await hasCount(page.getByLabel("Father's name"), 0)

      await fillForeignCard(page, FAKE_DE)
      await waitForDraftSaved(page)
      await shot(page, `${tag}-2-card`)
      await expectAxeClean(page)

      // A reload loses nothing: the draft comes back from the server.
      await page.reload()
      await hydrated(page)
      await hasValue(labelled(page, 'First name'), FAKE_DE.firstName)
      await hasValue(labelled(page, 'Document number'), FAKE_DE.documentNumber)

      await page.getByRole('button', { name: 'Save guest' }).click()
      await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
      await shows(page.getByText('Guests missing: 1'))
      await shot(page, `${tag}-3-guests`)
      await expectAxeClean(page)

      await page.getByRole('button', { name: 'Continue' }).click()
      await shows(page.getByRole('heading', { level: 2, name: 'House rules' }))
      await shows(page.getByText('Version 4'))
      await shows(page.getByText('Please leave the keys inside.'))
      // Required: not accepted yet.
      await page.getByRole('button', { name: 'Continue' }).click()
      await shows(page.getByText('Accept the house rules to continue.'))
      await shot(page, `${tag}-4-rules`)
      await expectAxeClean(page)
      await page
        .getByLabel('I have read the house rules and I accept them')
        .check()
      await page.getByRole('button', { name: 'Continue' }).click()

      // The notice is not repeated: this step asks the lead guest to tell the others, with the notice closed.
      await shows(
        page.getByRole('heading', { level: 2, name: 'Tell the other guests' }),
      )
      await hasCount(page.getByText(/The controller is/), 0)
      await shot(page, `${tag}-5-privacy`)
      await expectAxeClean(page)
      await page
        .getByLabel('I have told the other guests about this notice')
        .check()
      await page.getByRole('button', { name: 'Continue' }).click()

      await shows(
        page.getByRole('heading', { level: 2, name: 'Review and submit' }),
      )
      await shot(page, `${tag}-6-review`)
      await expectAxeClean(page)
      await page.getByRole('button', { name: 'Submit check-in' }).click()

      await shows(page.getByText('Check-in complete').first())
      expect(
        await page
          .getByRole('link', { name: 'Back to your stay' })
          .getAttribute('href'),
      ).toBe(`/s/${token}?lang=en`)
      await shot(page, `${tag}-7-done`)
      await expectAxeClean(page)
      const body = await page.locator('body').innerText()
      expect(body).toContain(`${FAKE_DE.firstName} ${FAKE_DE.lastName}`)
      for (const secret of [
        FAKE_DE.birthDate,
        FAKE_DE.documentNumber,
        FAKE_DE.documentIssuedOn,
      ])
        expect(body).not.toContain(secret)

      // Opening the page again shows names and the complete mark only, with nothing to edit.
      await page.reload()
      await hydrated(page)
      await shows(page.getByText('Check-in complete').first())
      expect(await page.locator('body').innerText()).not.toContain(
        FAKE_DE.documentNumber,
      )
      await hasCount(page.getByLabel('Document number'), 0)

      const status = await db.execute<{ status: string; version: number }>(
        sql`select status, house_rules_version as version from check_in where stay_id = ${stayId}`,
      )
      expect(status.rows[0]).toMatchObject({ status: 'completed', version: 4 })
      await expectClean(v)
      await v.context.close()
    },
  )

  test('a guest added later gets their own arrival day, and only names show afterwards', async () => {
    const { token } = await stayWithLink({ numAdult: 2 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await fillForeignCard(page, FAKE_DE)
    await page.getByRole('button', { name: 'Save guest' }).click()
    await page.getByRole('button', { name: 'Continue' }).click()
    await page
      .getByLabel('I have read the house rules and I accept them')
      .check()
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Submit check-in' }).click()
    await shows(page.getByText('Check-in complete').first())
    await shows(page.getByText('Guests missing: 1'))

    await page.getByRole('button', { name: 'Add a guest' }).click()
    await fillForeignCard(page, FAKE_LATE)
    await labelled(page, 'Arrives on').fill(MIDDLE)
    await shot(page, 'check-in-en-320-8-late-guest')
    await expectAxeClean(page)
    await page.getByRole('button', { name: 'Save guest' }).click()

    await shows(page.getByText(`${FAKE_LATE.firstName} ${FAKE_LATE.lastName}`))
    await hasCount(page.getByText('Guests missing'), 0)
    await shot(page, 'check-in-en-320-9-done-two-guests')
    expect(await page.locator('body').innerText()).not.toContain(
      FAKE_LATE.documentNumber,
    )
    await expectClean(v)
    await v.context.close()
  })

  test('another guest who opens the link later reads the privacy notice before the first field (GR-1)', async () => {
    const { token } = await stayWithLink({ numAdult: 2 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await fillForeignCard(page, FAKE_DE)
    await page.getByRole('button', { name: 'Save guest' }).click()
    await shows(page.getByRole('button', { name: 'Continue' }))
    await page.reload()

    await page.getByRole('button', { name: 'Add a guest' }).click()

    await shows(
      page.getByRole('heading', { level: 3, name: 'How we use your data' }),
    )
    expect(await noticeBeforeCitizenship(page)).toBe(true)
    await expectClean(v)
    await v.context.close()
  })

  test('Save guest names the fields that need attention and moves focus to the list', async () => {
    const { token } = await stayWithLink()
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await labelled(page, 'Citizenship').selectOption('DE')
    await labelled(page, 'First name').fill('Testa')
    await page.getByRole('button', { name: 'Save guest' }).click()
    const summary = page.getByText('Please check these fields:')
    await shows(summary)
    await shows(page.getByRole('link', { name: 'Last name' }))
    await shows(page.getByText('This is needed.').first())
    await shot(page, 'check-in-en-320-errors')
    await expectAxeClean(page)
    // The radio field's link lands on its first radio (GST-3).
    await page.getByRole('link', { name: 'Sex as in the document' }).click()
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id ?? ''))
      .toBe('guest-lead-sex')
    await v.context.close()
  })
})

describe('a Bulgarian citizen in Bulgarian', () => {
  test.each([320, 1440])(
    'asks for Cyrillic names and the ЕГН, warns softly, and still saves at %i px',
    async (width) => {
      const { token } = await stayWithLink()
      const v = await visit(`/s/${token}/check-in?lang=bg`, width)
      const { page } = v
      const tag = `check-in-bg-${width}`
      await shows(
        page.getByRole('heading', { level: 1, name: 'Онлайн настаняване' }),
      )
      await labelled(page, 'Гражданство').selectOption('BG')
      await shows(page.getByLabel('Бащино име'))
      await shows(page.getByLabel('ЕГН'))
      await labelled(page, 'Собствено име').fill(FAKE_BG.firstName)
      // The father's name is left empty on purpose: a soft warning, never a block.
      await labelled(page, 'Фамилия').fill(FAKE_BG.lastName)
      await labelled(page, 'Дата на раждане').fill(FAKE_BG.birthDate)
      await chooseSex(page, 'Мъж')
      await labelled(page, 'ЕГН').fill(FAKE_BG.egn)
      await labelled(page, 'Вид документ').selectOption('ICA')
      await labelled(page, 'Номер на документа').fill(FAKE_BG.documentNumber)
      await labelled(page, 'Дата на издаване').fill(FAKE_BG.documentIssuedOn)
      await page.getByLabel('Бащино име').focus()
      await labelled(page, 'Фамилия').focus()
      await shows(page.getByText('Това ЕГН изглежда сгрешено. Проверете го.'))
      await shows(
        page.getByText('Оставили сте това празно. Проверете документа.'),
      )
      await shot(page, `${tag}-1-warnings`)
      await expectAxeClean(page)

      await page.getByRole('button', { name: 'Запази госта' }).click()
      await shows(page.getByRole('heading', { level: 2, name: 'Други гости' }))
      await shot(page, `${tag}-2-guests`)
      await expectAxeClean(page)
      await expectClean(v)
      await v.context.close()
    },
  )

  test('Latin names for a Bulgarian are refused with a Bulgarian message', async () => {
    const { token } = await stayWithLink()
    const v = await visit(`/s/${token}/check-in?lang=bg`, 320)
    const { page } = v
    await labelled(page, 'Гражданство').selectOption('BG')
    await labelled(page, 'Собствено име').fill('Test')
    await labelled(page, 'Фамилия').focus()
    await shows(page.getByText('Пишете това с кирилица.'))
    await v.context.close()
  })
})

describe('a minor', () => {
  test('a child under 18 can be saved with no document', async () => {
    const { token } = await stayWithLink({ numAdult: 1, numChild: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await fillForeignCard(page, FAKE_DE)
    await page.getByRole('button', { name: 'Save guest' }).click()
    await page.getByRole('button', { name: 'Add a guest' }).click()
    const born = addDays(TODAY, -365 * 8)
    await labelled(page, 'Citizenship').selectOption('DE')
    await labelled(page, 'First name').fill('Kid')
    await labelled(page, 'Last name').fill('Beispiel')
    await labelled(page, 'Date of birth').fill(born)
    await chooseSex(page, 'Male')
    await shows(page.getByText(/Not needed for a guest under 18/))
    // A type chosen and cleared again takes the suggested issuing country with it (GR-4).
    await labelled(page, 'Document type').selectOption('PAS')
    await hasValue(labelled(page, 'Issuing country'), 'DE')
    await labelled(page, 'Document type').selectOption('')
    await hasValue(labelled(page, 'Issuing country'), '')
    await page.getByRole('button', { name: 'Save guest' }).click()
    // Saved: the card closes and the list shows both guests as saved, the child by name.
    await shows(page.getByText('Kid Beispiel'))
    await hasCount(page.getByText('Saved', { exact: true }), 2)
    await hasCount(page.getByText('Guests missing'), 0)
    await hasCount(page.getByLabel('Citizenship'), 0)
    await v.context.close()
  })
})

describe('a link that cannot be used', () => {
  test.each([
    ['an unknown link', `/s/${'A'.repeat(43)}/check-in`],
    ['a malformed link', '/s/not-a-token/check-in'],
  ])('%s shows one generic page', async (_name, path) => {
    const v = await visit(path, 320, 404)
    await shows(
      v.page.getByRole('heading', { name: 'This page is not available' }),
    )
    await hasCount(v.page.getByLabel('Citizenship'), 0)
    await expectAxeClean(v.page)
    await shot(v.page, 'check-in-unavailable-320')
    await v.context.close()
  })
})

describe('the failure limit (decision 121)', () => {
  test('one load of a dead check-in link counts as one failure', async () => {
    const { token } = await stayWithLink()
    // An address of its own (the limiter counts per address), so no other test shares its count.
    const load = async (path: string): Promise<number> =>
      (
        await fetch(`${server.url}${path}`, {
          headers: { 'x-real-ip': '203.0.113.121' },
        })
      ).status
    const dead = `/s/${'B'.repeat(43)}/check-in`
    for (let loads = 0; loads < 9; loads += 1)
      expect(await load(dead)).toBe(404)
    // Nine refused loads are nine failures, one under the limit of ten: a live link still opens.
    expect(await load(`/s/${token}/check-in`)).toBe(200)
    // The tenth reaches the limit; then every link is refused for this address (direct calls included), with 429 so
    // the phone's saved door-code page is kept (test/e2e/guest-contact-offline.e2e.test.ts).
    expect(await load(dead)).toBe(404)
    expect(await load(`/s/${token}/check-in`)).toBe(429)
  })
})

describe('keyboard', () => {
  test('the card can be filled and saved with the keyboard alone', async () => {
    const { token } = await stayWithLink()
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await tabTo(page, 'citizenship')
    await page.keyboard.type('Germany')
    await hasValue(labelled(page, 'Citizenship'), 'DE')
    await tabTo(page, 'firstName')
    await page.keyboard.type(FAKE_DE.firstName)
    await tabTo(page, 'lastName')
    await page.keyboard.type(FAKE_DE.lastName)
    await tabTo(page, 'birthDate')
    // Day equal to month: the native date field orders its parts by the browser's own locale (day first on a
    // British Mac, month first on Linux CI whatever the context locale), so only such a date types the same in both.
    await page.keyboard.type('05051990')
    await tabTo(page, 'sex')
    await page.keyboard.press('Space')
    await tabTo(page, 'documentType')
    await page.keyboard.type('Passport')
    await tabTo(page, 'documentNumber')
    await page.keyboard.type(FAKE_DE.documentNumber)
    await tabTo(page, 'documentIssuedOn')
    await page.keyboard.type('03032021')
    await hasValue(labelled(page, 'Date of birth'), '1990-05-05')
    await hasValue(labelled(page, 'Date of issue'), '2021-03-03')
    await hasValue(labelled(page, 'Issuing country'), 'DE')
    await tabTo(page, 'Save guest')
    await page.keyboard.press('Enter')
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
    await shows(page.getByText('Guests missing: 1'))
    await v.context.close()
  })

  test('after a step change focus moves to the new heading', async () => {
    const { token } = await stayWithLink()
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await fillForeignCard(page, FAKE_DE)
    await page.getByRole('button', { name: 'Save guest' }).click()
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.textContent.trim() ?? ''),
      )
      .toBe('Other guests')
    await v.context.close()
  })
})
