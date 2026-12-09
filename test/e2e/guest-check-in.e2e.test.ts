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
import { issueLink } from '#/modules/guest-links'
import { GUEST_FUNCTION_IDS } from '#/server/guest/function-ids'
import { insertLink } from '#/modules/guest-links/index.server'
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

/** Running animations have finished: a dialog still fading in would be read as low contrast. */
async function settled(page: Page): Promise<void> {
  // allSettled: an animation cancelled part-way (a transition interrupted by the next state) rejects `finished`.
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((a) => a.finished)),
  )
}

async function expectAxeClean(page: Page): Promise<void> {
  await settled(page)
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

/** Past the "Before you start" screen, when it is showing (a new check-in opens on it). */
async function start(page: Page, name = 'Start'): Promise<void> {
  const button = page.getByRole('button', { name, exact: true })
  if ((await button.count()) > 0) await button.click()
}

/** From a card's first screen (about the guest) to its document screen. */
async function toDocument(page: Page, name = 'Continue'): Promise<void> {
  await page.locator('form').getByRole('button', { name, exact: true }).click()
}

/** Fills the foreign adult card (group eea_ch) the way a guest would, tabbing out of each field. */
async function fillForeignCard(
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
      // The short privacy notice is on the first screen, readable without opening anything, and no field is on
      // that screen: nothing can be typed before it has been shown (GDPR Art. 13).
      const notice = page.getByRole('heading', {
        level: 3,
        name: 'How we use your data',
      })
      await shows(notice)
      await shows(page.getByText(/The controller is „Ел енд Ди“ ООД/))
      await hasCount(page.getByLabel('Citizenship'), 0)
      await shot(page, `${tag}-1-start`)
      await expectAxeClean(page)
      // The full notice opens from it: the complete text, what is kept (one card per kind of data) and the rights.
      await page.getByRole('button', { name: 'Read the full notice' }).click()
      const full = page.getByRole('dialog', { name: 'Privacy notice' })
      await shows(
        full.getByRole('list', {
          name: 'What we keep, why, on what basis and for how long',
        }),
      )
      await shows(full.getByText(/Tourism Act, Art. 116/))
      await shows(full.getByText(/Our processors are Railway/))
      await shows(full.getByText(/Commission for Personal Data Protection/))
      // The retention lines come from the settings (the defaults here: 732 and 90 days).
      await shows(full.getByText('Kept: 3 months after check-out'))
      await shows(full.getByText('Kept: 2 years after check-out').first())
      await expectAxeClean(page)
      await shot(page, `${tag}-1b-full-notice`)
      await full.getByRole('button', { name: 'Back to check-in' }).click()
      await start(page)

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
      await toDocument(page)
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
      await expect
        .poll(
          () =>
            page
              .getByText(/The controller is/)
              .first()
              .isVisible(),
          {
            timeout: SHOW_MS,
          },
        )
        .toBe(false)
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

  test('another guest who opens the link later reads the privacy notice before the first field', async () => {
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

  test('a draft started on another phone opens on the card, with the privacy notice above it', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const first = await visit(`/s/${token}/check-in?lang=en`, 320)
    await fillForeignCard(first.page, FAKE_DE)
    await waitForDraftSaved(first.page)
    await first.context.close()

    // A second browser context is a second phone: nothing of the first screen was ever shown here.
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await hasValue(labelled(page, 'First name'), FAKE_DE.firstName)
    await hasCount(page.getByRole('button', { name: 'Start', exact: true }), 0)
    await shows(
      page.getByRole('heading', { level: 3, name: 'How we use your data' }),
    )
    expect(await noticeBeforeCitizenship(page)).toBe(true)
    await shot(page, 'check-in-en-320-resumed-draft')
    await expectAxeClean(page)
    await expectClean(v)
    await v.context.close()
  })

  test('on a phone the tab bar gives way during check-in and Exit leads back home', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await start(page)
    await shows(labelled(page, 'Citizenship'))
    await expect
      .poll(() => page.locator('.ui-shell__nav').isVisible())
      .toBe(false)
    const exit = page.getByRole('link', { name: 'Exit', exact: true })
    await shows(exit)
    await settled(page)
    await exit.click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/s/${token}`)
    await shows(page.locator('.ui-shell__nav'))
    await expectClean(v)
    await v.context.close()
  })

  test('Save guest names the fields that need attention and moves focus to the list', async () => {
    const { token } = await stayWithLink()
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await start(page)
    await labelled(page, 'Citizenship').selectOption('DE')
    await labelled(page, 'First name').fill('Testa')
    await toDocument(page)
    await page.getByRole('button', { name: 'Save guest' }).click()
    const summary = page.getByText('Please check these fields:')
    await shows(summary)
    await shows(page.getByRole('link', { name: 'Last name' }))
    await shows(page.getByText('This is needed.').first())
    await shot(page, 'check-in-en-320-errors')
    await expectAxeClean(page)
    // The radio field's link opens the screen it is on and lands on its first radio.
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
      // The start screen and the full notice in Bulgarian, where the words run longer.
      await shows(
        page.getByRole('heading', { level: 2, name: 'Преди да започнете' }),
      )
      await shot(page, `${tag}-0-start`)
      await expectAxeClean(page)
      await page
        .getByRole('button', { name: 'Прочетете пълното уведомление' })
        .click()
      const full = page.getByRole('dialog', {
        name: 'Уведомление за поверителност',
      })
      await shows(full.getByText(/Обработващи данни са Railway/))
      await expectAxeClean(page)
      await shot(page, `${tag}-0b-full-notice`)
      await full
        .getByRole('button', { name: 'Назад към регистрацията' })
        .click()
      await start(page, 'Започнете')
      await labelled(page, 'Гражданство').selectOption('BG')
      await shows(page.getByLabel('Бащино име'))
      await shows(page.getByLabel('ЕГН'))
      await labelled(page, 'Собствено име').fill(FAKE_BG.firstName)
      // The father's name is left empty on purpose: a soft warning, never a block.
      await labelled(page, 'Фамилия').fill(FAKE_BG.lastName)
      await labelled(page, 'Дата на раждане').fill(FAKE_BG.birthDate)
      await chooseSex(page, 'Мъж')
      await labelled(page, 'ЕГН').fill(FAKE_BG.egn)
      await page.getByLabel('Бащино име').focus()
      await labelled(page, 'Фамилия').focus()
      await shows(page.getByText('Това ЕГН изглежда сгрешено. Проверете го.'))
      await shows(
        page.getByText('Оставили сте това празно. Проверете документа.'),
      )
      await shot(page, `${tag}-1-warnings`)
      await expectAxeClean(page)

      await toDocument(page, 'Напред')
      await labelled(page, 'Вид документ').selectOption('ICA')
      await labelled(page, 'Номер на документа').fill(FAKE_BG.documentNumber)
      await labelled(page, 'Дата на издаване').fill(FAKE_BG.documentIssuedOn)
      await shot(page, `${tag}-1b-document`)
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
    await start(page, 'Започнете')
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
    await toDocument(page)
    await shows(page.getByText(/Not needed for a guest under 18/))
    // A type chosen and cleared again takes the suggested issuing country with it.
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
    // The tenth reaches the limit; then every link that does not open is refused for this address (direct calls
    // included), with 429 (test/e2e/guest-contact-offline.e2e.test.ts). A live link still opens.
    expect(await load(dead)).toBe(404)
    expect(await load(dead)).toBe(429)
    expect(await load(`/s/${token}/check-in`)).toBe(200)
  })
})

describe('keyboard', () => {
  test('the card can be filled and saved with the keyboard alone', async () => {
    const { token } = await stayWithLink()
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await start(page)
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
    await hasValue(labelled(page, 'Date of birth'), '1990-05-05')
    await tabTo(page, 'Continue')
    await page.keyboard.press('Enter')
    // The new screen's title has focus, so the next Tab reaches its first field.
    await tabTo(page, 'documentType')
    await page.keyboard.type('Passport')
    await tabTo(page, 'documentNumber')
    await page.keyboard.type(FAKE_DE.documentNumber)
    await tabTo(page, 'documentIssuedOn')
    await page.keyboard.type('03032021')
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

describe('the step in the address', () => {
  const stepInAddress = (page: Page): string | null =>
    new URL(page.url()).searchParams.get('step')

  test('Back goes to the step before, a reload stays on the step, and a language switch keeps it', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await reachRules(page, 'en')
    expect(stepInAddress(page)).toBe('rules')

    await page.reload()
    await hydrated(page)
    await shows(page.getByRole('heading', { level: 2, name: 'House rules' }))

    await page.goBack()
    await shows(page.getByRole('heading', { level: 2, name: 'Other guests' }))
    expect(stepInAddress(page)).toBe('guests')
    await page.goForward()
    await shows(page.getByRole('heading', { level: 2, name: 'House rules' }))

    await page.getByRole('link', { name: 'Български' }).click()
    await shows(
      page.getByRole('heading', { level: 2, name: 'Правила за дома' }),
    )
    expect(stepInAddress(page)).toBe('rules')
    await expectClean(v)
    await v.context.close()
  })

  test('a step asked for before the steps ahead of it are done opens the first one not done', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en&step=review`, 320)
    const { page } = v
    // Nothing saved yet: the start screen of the lead guest's part.
    await shows(page.getByRole('button', { name: 'Start', exact: true }))
    await hasCount(
      page.getByRole('heading', { level: 2, name: 'Review and submit' }),
      0,
    )
    await v.context.close()
  })

  test('when the re-read after submitting fails, the page reloads and shows the check-in complete', async () => {
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await reachRules(page, 'en')
    await page.getByLabel(WORDS.en.accept).check()
    await page.getByRole('button', { name: 'Continue' }).click()
    await shows(
      page.getByRole('heading', { level: 2, name: 'Tell the other guests' }),
    )
    await page.getByRole('button', { name: 'Continue' }).click()
    await shows(
      page.getByRole('heading', { level: 2, name: 'Review and submit' }),
    )

    const formRead =
      GUEST_FUNCTION_IDS[
        'src/server/guest/check-in.ts--getCheckInForm_createServerFn_handler'
      ]
    await page.route(`**/_serverFn/${formRead}**`, (route) => route.abort())
    await page.getByRole('button', { name: 'Submit check-in' }).click()
    await shows(page.getByText('Check-in complete').first())
    await v.context.close()
  })
})

// Made-up rules: three forbidden, as on most stays, then more of both kinds to fill the list.
const SIGNS = [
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
const SIGNS_VERSION = 5

const WORDS = {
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

const KIND_WORDS = {
  en: { forbidden: 'Not allowed', asked: 'Please' },
  bg: { forbidden: 'Не е позволено', asked: 'Молим' },
} as const

async function putRules(value: unknown): Promise<void> {
  await db.execute(sql`
    update setting set value = ${JSON.stringify(value)}::jsonb where key = 'checkin.house_rules'`)
}

/** Fills the lead guest's card by field name (the same in both languages) and stops on the house rules step. */
async function reachRules(page: Page, lang: 'en' | 'bg'): Promise<void> {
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

describe('house rules shown as signs', () => {
  afterAll(() => putRules(RULES))

  test.each([
    [1, 320, 'en'],
    [3, 320, 'en'],
    [3, 320, 'bg'],
    [3, 1440, 'en'],
    [8, 320, 'bg'],
    [8, 1440, 'en'],
  ] as const)(
    '%i picked out, at %i px in %s: each a sign with its title, the full text one tap away, and accepted as that version',
    async (count, width, lang) => {
      const signs = SIGNS.slice(0, count)
      await putRules({ ...RULES, version: SIGNS_VERSION, highlights: signs })
      const { token, stayId } = await stayWithLink({ numAdult: 1 })
      const v = await visit(`/s/${token}/check-in?lang=${lang}`, width)
      const { page } = v
      const w = WORDS[lang]
      const tag = `rules-signs-${count}-${lang}-${width}`
      await reachRules(page, lang)

      // One item per rule, in the owner's order, with the detail line when there is one.
      const list = page.getByRole('list', { name: w.rules })
      await hasCount(list.getByRole('listitem'), count)
      for (const rule of signs) {
        await shows(list.getByText(rule.title[lang], { exact: true }))
        if (rule.detail[lang] !== '')
          await shows(list.getByText(rule.detail[lang], { exact: true }))
      }
      // The sign is a picture: a screen reader hears in words whether a rule forbids or asks.
      const heard = await list.getByRole('listitem').allTextContents()
      expect(heard.map((text) => text.split(':')[0])).toEqual(
        signs.map((rule) => KIND_WORDS[lang][rule.kind]),
      )
      await shows(page.getByText(w.version))
      // The full text stays out of sight until asked for.
      expect(await page.getByText(w.lastParagraph).first().isVisible()).toBe(
        false,
      )
      await shot(page, `${tag}-1-step`)
      await expectAxeClean(page)
      await noSidewaysScroll(page)

      await page.getByRole('button', { name: w.full }).click()
      const full = page.getByRole('dialog', { name: w.rules })
      await shows(full.getByText(w.lastParagraph))
      await shows(full.getByText(w.version))
      await expectAxeClean(page)
      await shot(page, `${tag}-2-full`)
      await full.getByRole('button', { name: w.close }).click()
      await hasCount(page.getByRole('dialog'), 0)

      // Accepting records the version that carries these signs.
      await page.getByLabel(w.accept).check()
      await page.getByRole('button', { name: w.next }).click()
      await expect
        .poll(
          async () =>
            (
              await db.execute<{ version: number | null }>(
                sql`select house_rules_version as version from check_in where stay_id = ${stayId}`,
              )
            ).rows[0]?.version ?? null,
          { timeout: SHOW_MS },
        )
        .toBe(SIGNS_VERSION)
      await expectClean(v)
      await v.context.close()
    },
  )

  test('Continue without the tick on a phone with 8 rules: focus moves to the tick box and its error is in sight', async () => {
    await putRules({ ...RULES, version: SIGNS_VERSION, highlights: SIGNS })
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await reachRules(page, 'en')
    await page.getByRole('button', { name: WORDS.en.next }).click()
    await shows(page.getByText('Accept the house rules to continue.'))

    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.getAttribute('name')),
      )
      .toBe('accept-house-rules')
    // In sight: inside the window and above the Continue bar fixed at the bottom edge.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const error = document.querySelector('.ui-check .ui-field__error')
          const bar = document.querySelector('.check-in-actions')
          if (!error || !bar) return 'missing'
          const box = error.getBoundingClientRect()
          return box.top >= 0 && box.bottom <= bar.getBoundingClientRect().top
            ? 'in sight'
            : `top ${Math.round(box.top)}, bar ${Math.round(bar.getBoundingClientRect().top)}`
        }),
      )
      .toBe('in sight')
    await expectClean(v)
    await v.context.close()
  })

  test('with none picked out the full text shows as before, with no link to it', async () => {
    await putRules({ ...RULES, highlights: [] })
    const { token } = await stayWithLink({ numAdult: 1 })
    const v = await visit(`/s/${token}/check-in?lang=en`, 320)
    const { page } = v
    await reachRules(page, 'en')

    await shows(page.getByText(WORDS.en.lastParagraph))
    await hasCount(page.getByRole('list', { name: 'House rules' }), 0)
    await hasCount(page.getByRole('button', { name: WORDS.en.full }), 0)
    await v.context.close()
  })
})
