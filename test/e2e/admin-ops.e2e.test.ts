// The owner's operations pages in Chromium against the production build: the header (navigation, urgent count, job
// health, the no-alert-channel notice), alerts (acknowledge), ЕСТИ (export with the exact file bytes, discard, mark
// submitted), and settings (a group save, a refusal, access points with the masked lockbox code). Each page at 320
// and 1440 px: no CSP violation, no console error, no sideways scroll, axe WCAG 2.2 AA. Screenshots go to
// UI_SCREENS_DIR when it is set. Made-up people only; the file's content is never printed.
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import { buildAlert } from '#/modules/alerts'
import type { AlertSubject } from '#/modules/alerts'
import {
  raiseAlert,
  resolveAlertsByDedupeKey,
} from '#/modules/alerts/index.server'
import {
  addGuest,
  getOrCreateCheckIn,
  updateGuest,
} from '#/modules/check-in/index.server'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'
import type { CookieJar } from '../support/cookie-jar'
import { addSessionCookies, signInOwner } from '../support/owner-session'

const server = inject('server')
const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.from(inject('dataKeyV1'), 'hex') },
})
const WIDTHS = [320, 1440] as const
const HEIGHT = 900
const SCREENS_DIR = process.env.UI_SCREENS_DIR
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const LOCKBOX_CODE = '90817'
const GUEST_FIRST_NAME = 'Lucrezio'
const GUEST_DOCUMENT = 'YA7654321'

declare global {
  interface Window {
    __cspViolations?: Array<string>
  }
}

let browser: Browser
let jar: CookieJar

beforeAll(async () => {
  browser = await chromium.launch()
  jar = await signInOwner(server, '198.51.100.31')
})

afterAll(async () => {
  await browser.close()
  await db.$client.end()
})

interface Visit {
  readonly page: Page
  readonly context: BrowserContext
  readonly errors: Array<string>
}

async function visit(path: string, width: number): Promise<Visit> {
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
  const errors: Array<string> = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  const response = await page.goto(`${server.url}${path}`)
  expect(response?.status()).toBe(200)
  expect(new URL(page.url()).pathname).toBe(path)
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

async function sidewaysPixels(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.documentElement
    return Math.max(0, root.scrollWidth - root.clientWidth)
  })
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!SCREENS_DIR) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await page.screenshot({
    path: join(SCREENS_DIR, `${name}.png`),
    fullPage: true,
  })
}

/** Running animations have finished: a sheet still sliding in would be read as half-drawn. */
async function settled(page: Page): Promise<void> {
  // allSettled: an animation cancelled part-way (a transition interrupted by the next state) rejects `finished`.
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((a) => a.finished)),
  )
}

/** The checks every page of this file passes at every width. */
async function expectClean(v: Visit, name: string): Promise<void> {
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

async function putSetting(key: string, value: unknown): Promise<void> {
  await db.execute(sql`
    insert into setting (key, value) values (${key}, ${JSON.stringify(value)}::jsonb)
    on conflict (key) do update set value = excluded.value`)
}

async function resetOps(): Promise<void> {
  await db.execute(
    sql`truncate alert, registration, registration_batch, guest, check_in, stay, access_point, audit_log,
      setting, integration_state cascade`,
  )
}

async function raise(subject: AlertSubject, at: Date) {
  const built = buildAlert(subject, {
    now: at,
    adminOrigin: server.origin,
    linkFailureUrgentHours: 72,
  })
  if (!built.ok) throw new Error('test alert refused')
  return (await raiseAlert(db, built.value, at)).alert
}

let bookingId = 95_000_000

/** A confirmed A10 stay that arrived yesterday, with one confirmed guest (made up). */
async function seedReportableStay(): Promise<string> {
  const stayId = newId()
  bookingId += 1
  const today = sofiaDateOf(new Date())
  await db.execute(sql`
    insert into stay (id, beds24_booking_id, beds24_room_id, apartment_id, status, beds24_status, channel,
      arrival_on, departure_on, beds24_modified_at, last_synced_at)
    values (${stayId}, ${bookingId}, 761494, ${A10_ID}, 'confirmed', 'confirmed', 'airbnb',
      ${addDays(today, -1)}, ${addDays(today, 2)}, now(), now())`)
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

describe('layout', () => {
  beforeAll(resetOps)

  test('shows the navigation, job health and the no-channel notice, and the Security page still works', async () => {
    const a = await raise({ kind: 'times_not_set' }, new Date())
    expect(a.severity).toBe('urgent')
    for (const width of WIDTHS) {
      const v = await visit('/admin/security', width)
      const nav = v.page.getByRole('navigation', { name: 'Admin' })
      // On a phone or tablet the less-used pages are behind "More"; a laptop's rail lists them all.
      const more = nav.getByRole('button', { name: 'More' })
      if (await more.isVisible()) {
        await more.click()
        await expect.poll(() => more.getAttribute('aria-expanded')).toBe('true')
      }
      for (const name of ['Stays', 'Alerts', 'ЕСТИ', 'Settings', 'Security']) {
        await expect
          .poll(() =>
            nav.getByRole('link', { name: new RegExp(`^${name}`) }).count(),
          )
          .toBe(1)
      }
      await expect
        .poll(() => nav.getByRole('link', { name: /Alerts/ }).textContent())
        .toContain('1 urgent open')
      await expect
        .poll(() => v.page.getByText('No alert channel is set up').isVisible())
        .toBe(true)
      await v.page
        .getByText(/^Jobs on time|stale$/)
        .first()
        .click()
      await expect
        .poll(() =>
          v.page
            .getByRole('list', { name: 'Last success of each job' })
            .isVisible(),
        )
        .toBe(true)
      await expectClean(v, `layout-security-${width}`)
      await v.context.close()
    }
  })
})

describe('the More sheet on a phone', () => {
  test('opens from the tab bar, closes on Escape with focus back on the button, and leads to a page', async () => {
    const v = await visit('/admin', 320)
    const nav = v.page.getByRole('navigation', { name: 'Admin' })
    const more = nav.getByRole('button', { name: 'More' })
    const guides = nav.getByRole('link', { name: /^Guides/ })
    expect(await more.getAttribute('aria-expanded')).toBe('false')
    expect(await guides.isVisible()).toBe(false)

    await more.click()
    await expect.poll(() => more.getAttribute('aria-expanded')).toBe('true')
    for (const name of ['Guides', 'Settings', 'Security']) {
      await expect
        .poll(() =>
          nav.getByRole('link', { name: new RegExp(`^${name}`) }).isVisible(),
        )
        .toBe(true)
    }
    await settled(v.page)
    await expectClean(v, 'more-sheet-open-320')

    await v.page.keyboard.press('Escape')
    await expect.poll(() => more.getAttribute('aria-expanded')).toBe('false')
    expect(
      await v.page.evaluate(() =>
        document.activeElement?.classList.contains('ui-shell__more-button'),
      ),
    ).toBe(true)

    await more.click()
    await guides.click()
    await expect
      .poll(() => new URL(v.page.url()).pathname)
      .toBe('/admin/guides')
    await expect.poll(() => more.getAttribute('aria-expanded')).toBe('false')
    await v.context.close()
  })
})

describe('alerts', () => {
  beforeAll(async () => {
    await resetOps()
    const now = new Date()
    const stayId = newId()
    await raise(
      {
        kind: 'code_not_working',
        stay: {
          id: stayId,
          beds24BookingId: 82_000_001,
          apartmentCode: 'A10',
          arrivalOn: sofiaDateOf(now),
          departureOn: addDays(sofiaDateOf(now), 2),
        },
      },
      now,
    )
    await raise({ kind: 'sync_failing', source: 'pull' }, now)
    const old = await raise({ kind: 'sync_failing', source: 'token' }, now)
    await resolveAlertsByDedupeKey(db, old.dedupeKey, now)
  })

  test.each(WIDTHS)(
    'lists open and resolved alerts at %i px',
    async (width) => {
      const v = await visit('/admin/alerts', width)
      const open = v.page.getByRole('list', { name: 'Open alerts' })
      await expect.poll(() => open.getByRole('listitem').count()).toBe(2)
      expect(await open.getByRole('listitem').first().textContent()).toContain(
        'Urgent',
      )
      const resolved = v.page.getByRole('list', { name: 'Resolved alerts' })
      expect(await resolved.getByRole('listitem').count()).toBe(1)
      await expectClean(v, `alerts-${width}`)
      await v.context.close()
    },
  )

  test('acknowledging stops the button and writes the audit entry', async () => {
    const v = await visit('/admin/alerts', 1440)
    await v.page.getByRole('button', { name: 'Acknowledge' }).click()
    await expect
      .poll(() =>
        v.page.getByText('Acknowledged. It will not repeat.').isVisible(),
      )
      .toBe(true)
    await expect
      .poll(() => v.page.getByRole('button', { name: 'Acknowledge' }).count())
      .toBe(0)
    const acked = await db.execute(
      sql`select count(*)::int as n from alert where acknowledged_at is not null`,
    )
    expect(acked.rows[0]?.n).toBe(1)
    const audit = await db.execute(
      sql`select action from audit_log where action = 'alert_acknowledged'`,
    )
    expect(audit.rows).toHaveLength(1)
    await v.context.close()
  })

  test('the owner resolves an event alert; one a check owns clears by itself', async () => {
    const v = await visit('/admin/alerts', 1440)
    const open = v.page.getByRole('list', { name: 'Open alerts' })
    const sync = open.getByRole('listitem').filter({ hasText: /sync/i })
    await expect
      .poll(() => sync.getByText('Clears by itself when fixed.').isVisible())
      .toBe(true)
    expect(await sync.getByRole('button', { name: 'Resolve' }).count()).toBe(0)

    await open.getByRole('button', { name: 'Resolve' }).click()
    await expect.poll(() => open.getByRole('listitem').count()).toBe(1)
    const resolved = v.page.getByRole('list', { name: 'Resolved alerts' })
    await expect.poll(() => resolved.getByRole('listitem').count()).toBe(2)
    const audit = await db.execute(
      sql`select subject_type, details from audit_log where action = 'alert_resolved'`,
    )
    expect(audit.rows).toEqual([
      { subject_type: 'alert', details: { kind: 'code_not_working' } },
    ])
    expect(v.errors).toEqual([])
    await v.context.close()
  })
})

/** 'YYYY-MM-DD' as the ЕСТИ file writes days: DD.MM.YYYY. */
const dmy = (day: string): string =>
  `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`

/**
 * The file the export must hand the browser for the seeded guest, byte for byte: UTF-8 BOM, the header in the
 * portal's column order, one CRLF, the guest's row (Italian passport, so no personal number) with DD.MM.YYYY dates
 * and HH:MM times, no line break at the end. Written out here, not by the app's own CSV code; the place id, floor
 * and the entry's register id are read from the database.
 */
async function expectedCsv(): Promise<Buffer> {
  const today = sofiaDateOf(new Date())
  const facts = await db.execute(sql`
    select a.esti_place_uin, a.floor, r.register_uin from registration r join apartment a on a.id = r.apartment_id
    where r.status = 'exported'`)
  expect(facts.rows).toHaveLength(1)
  const row = facts.rows[0] ?? {}
  const checkIn = `${dmy(addDays(today, -1))} 15:00`
  const header = [
    'AccomodationPlaceUin',
    'AccomodationRegisterUin',
    'RegistrationDate',
    'IdentityNumber',
    'FirstName',
    'MiddleName',
    'LastName',
    'BirthDate',
    'GenderTypeCode',
    'IdentityDocumentTypeCode',
    'IdentityDocumentNumber',
    'IdentityDocumentCountryCode',
    'Floor',
    'Room',
    'CheckInDate',
    'CheckOutDate',
    'TouristPackage',
    'AvgNightPrice',
    'RegistrationTypeCode',
  ]
  const guest = [
    String(row.esti_place_uin),
    String(row.register_uin),
    checkIn,
    '',
    GUEST_FIRST_NAME,
    '',
    'Esempiano',
    '15.06.1979',
    'M',
    'PAS',
    GUEST_DOCUMENT,
    'IT',
    String(row.floor),
    'A10',
    checkIn,
    `${dmy(addDays(today, 2))} 11:00`,
    'FALSE',
    '120.00',
    'NEW',
  ]
  return Buffer.from(`\uFEFF${header.join(';')}\r\n${guest.join(';')}`, 'utf8')
}

describe('ЕСТИ', () => {
  let reportedStayId = ''

  beforeAll(async () => {
    await resetOps()
    await putSetting('stay.check_in_time', '15:00')
    await putSetting('stay.check_out_time', '11:00')
    await db.execute(
      sql`update apartment set esti_avg_night_price = 120.00 where id = ${A10_ID}`,
    )
    reportedStayId = await seedReportableStay()
  })

  test.each(WIDTHS)('shows the waiting rows at %i px', async (width) => {
    const v = await visit('/admin/esti', width)
    await expect
      .poll(() =>
        v.page
          .getByRole('button', { name: /Export CSV \(1 waiting\)/ })
          .count(),
      )
      .toBe(1)
    const text = (await v.page.locator('main').textContent()) ?? ''
    expect(text).not.toContain(GUEST_FIRST_NAME)
    expect(text).not.toContain(GUEST_DOCUMENT)
    await expectClean(v, `esti-${width}`)
    await v.context.close()
  })

  test('export downloads the exact file, discard puts the rows back, submit moves the batch to the history', async () => {
    const v = await visit('/admin/esti', 1440)
    const exportButton = v.page
      .getByRole('button', { name: /Export CSV/ })
      .first()
    const [download] = await Promise.all([
      v.page.waitForEvent('download'),
      exportButton.click(),
    ])
    const bytes = await readFile(await download.path())
    expect(bytes.equals(await expectedCsv())).toBe(true)
    expect(download.suggestedFilename()).toMatch(
      /^esti-A10-\d{4}-\d{2}-\d{2}-.+\.csv$/,
    )
    await expect
      .poll(() =>
        v.page.getByRole('button', { name: 'Mark submitted' }).count(),
      )
      .toBe(1)
    expect((await v.page.locator('main').textContent()) ?? '').not.toContain(
      GUEST_DOCUMENT,
    )

    await v.page.getByRole('button', { name: 'Discard' }).click()
    const dialog = v.page.getByRole('dialog', { name: 'Discard this batch?' })
    await expect.poll(() => dialog.isVisible()).toBe(true)
    await dialog.getByRole('button', { name: 'Discard batch' }).click()
    await expect
      .poll(() =>
        v.page.getByRole('button', { name: 'Mark submitted' }).count(),
      )
      .toBe(0)
    await expect
      .poll(() =>
        v.page
          .getByRole('button', { name: /Export CSV \(1 waiting\)/ })
          .count(),
      )
      .toBe(1)

    const [second] = await Promise.all([
      v.page.waitForEvent('download'),
      v.page
        .getByRole('button', { name: /Export CSV/ })
        .first()
        .click(),
    ])
    expect((await readFile(await second.path())).length).toBeGreaterThan(3)
    await v.page.getByRole('button', { name: 'Mark submitted' }).click()
    await expect
      .poll(() =>
        v.page.getByRole('button', { name: 'Mark submitted' }).count(),
      )
      .toBe(0)
    const history = v.page.getByRole('table', {
      name: 'Submitted and discarded batches',
    })
    await expect
      .poll(() => history.getByText('Submitted', { exact: true }).count())
      .toBe(1)
    expect(await history.getByText('Discarded', { exact: true }).count()).toBe(
      1,
    )
    await expectClean(v, 'esti-after-1440')
    const audit = await db.execute(
      sql`select action from audit_log order by at, id`,
    )
    expect(audit.rows.map((r) => r.action)).toEqual([
      'esti_exported',
      'esti_batch_discarded',
      'esti_exported',
      'esti_batch_marked_submitted',
    ])
    await v.context.close()
  })

  test('stores the id ЕСТИ shows on a batch row; the correction names the guest, the change and that id', async () => {
    const v = await visit('/admin/esti', 1440)
    const history = v.page.getByRole('table', {
      name: 'Submitted and discarded batches',
    })
    await history.getByText(/1 row · ЕСТИ ids/).click()
    await history.getByLabel(/^ЕСТИ id of Lucrezio E\./).fill('R-2027/77')
    await history.getByRole('button', { name: 'Save id' }).click()
    await expect
      .poll(() => v.page.getByText('ЕСТИ id saved.').isVisible())
      .toBe(true)
    const stored = await db.execute(
      sql`select esti_registration_id from registration where status = 'submitted'`,
    )
    expect(stored.rows).toEqual([{ esti_registration_id: 'R-2027/77' }])
    const audit = await db.execute(
      sql`select subject_type, details from audit_log where action = 'esti_registration_id_set'`,
    )
    expect(audit.rows).toEqual([{ subject_type: 'registration', details: {} }])
    await v.context.close()

    const today = sofiaDateOf(new Date())
    await db.execute(
      sql`update stay set departure_on = ${addDays(today, 3)} where id = ${reportedStayId}`,
    )
    const after = await visit('/admin/esti', 1440)
    const corrections = after.page.getByRole('table', {
      name: 'Corrections to make in the ЕСТИ portal',
    })
    await expect.poll(() => corrections.getByRole('row').count()).toBe(2)
    const text = (await corrections.textContent()) ?? ''
    expect(text).toContain('Lucrezio E.')
    expect(text).toContain('Departure day')
    expect(text).toContain('R-2027/77')
    expect(text).not.toContain(GUEST_DOCUMENT)
    await expectClean(after, 'esti-corrections-1440')
    await after.context.close()
  })
})

describe('settings', () => {
  beforeAll(resetOps)

  test.each(WIDTHS)(
    'house rules at %i px: rules picked out as signs are saved as a new version, kept after a reload, and removable',
    async (width) => {
      await db.execute(
        sql`delete from setting where key = 'checkin.house_rules'`,
      )
      const v = await visit('/admin/settings', width)
      const { page } = v
      const card = page.getByRole('region', { name: 'House rules' })
      const saved = async (text: string) =>
        expect.poll(() => card.getByText(text).isVisible()).toBe(true)
      await card
        .getByLabel('English', { exact: true })
        .fill('No smoking inside.')
      await card
        .getByLabel('Bulgarian', { exact: true })
        .fill('Вътре не се пуши.')

      // A rule with no title in one language cannot be saved: the browser stops at the empty field.
      await card.getByRole('button', { name: 'Add a rule' }).click()
      const first = card.getByRole('group', { name: 'Rule 1' })
      // The keyboard lands in the new rule.
      await expect
        .poll(() =>
          first
            .getByLabel('Sign')
            .evaluate((el) => el === document.activeElement),
        )
        .toBe(true)
      await first.getByLabel('Sign').selectOption('smoking')
      await first.getByLabel('Title, English').fill('No smoking inside')
      await card.getByRole('button', { name: 'Save house rules' }).click()
      expect(
        await first
          .getByLabel('Title, Bulgarian')
          .evaluate((field: HTMLInputElement) => field.validity.valueMissing),
      ).toBe(true)
      expect(
        (
          await db.execute(
            sql`select 1 from setting where key = 'checkin.house_rules'`,
          )
        ).rows,
      ).toEqual([])

      await first.getByLabel('Title, Bulgarian').fill('Не се пуши вътре')
      await first.getByLabel('Detail, English').fill('The balcony is fine.')
      await card.getByRole('button', { name: 'Add a rule' }).click()
      const second = card.getByRole('group', { name: 'Rule 2' })
      await second.getByLabel('Sign').selectOption('quiet')
      await second.getByLabel('Shown as').selectOption('asked')
      await second.getByLabel('Title, English').fill('Quiet after 22:00')
      await second.getByLabel('Title, Bulgarian').fill('Тишина след 22:00')
      await card.getByRole('button', { name: 'Save house rules' }).click()
      await saved('Saved as version 1.')
      await expectClean(v, `settings-house-rules-${width}`)

      const stored = await db.execute<{ value: { highlights: unknown } }>(
        sql`select value from setting where key = 'checkin.house_rules'`,
      )
      expect(stored.rows[0].value.highlights).toEqual([
        {
          sign: 'smoking',
          kind: 'forbidden',
          title: { en: 'No smoking inside', bg: 'Не се пуши вътре' },
          detail: { en: 'The balcony is fine.', bg: '' },
        },
        {
          sign: 'quiet',
          kind: 'asked',
          title: { en: 'Quiet after 22:00', bg: 'Тишина след 22:00' },
          detail: { en: '', bg: '' },
        },
      ])

      // After a reload the rules are there, in order; moving one up and removing one each make a new version.
      await page.reload()
      await expect
        .poll(() => first.getByLabel('Title, English').inputValue())
        .toBe('No smoking inside')
      await second.getByRole('button', { name: 'Move up rule 2' }).click()
      await expect
        .poll(() => first.getByLabel('Title, English').inputValue())
        .toBe('Quiet after 22:00')
      await second.getByRole('button', { name: 'Remove rule 2' }).click()
      await expect.poll(() => card.getByRole('group').count()).toBe(1)
      // The removed rule's button is gone: the keyboard moves to "Add a rule", not to the top of the page.
      await expect
        .poll(() =>
          card
            .getByRole('button', { name: 'Add a rule' })
            .evaluate((el) => el === document.activeElement),
        )
        .toBe(true)
      await card.getByRole('button', { name: 'Save house rules' }).click()
      await saved('Saved as version 2.')
      const after = await db.execute<{
        value: { highlights: Array<{ sign: string }> }
      }>(sql`select value from setting where key = 'checkin.house_rules'`)
      expect(after.rows[0].value.highlights.map((rule) => rule.sign)).toEqual([
        'quiet',
      ])
      await v.context.close()
      // Leave the settings and their audit trail as the next tests expect to find them.
      await db.execute(
        sql`delete from setting where key = 'checkin.house_rules'`,
      )
      await db.execute(
        sql`delete from audit_log where subject_id = 'checkin.house_rules'`,
      )
    },
  )

  test('house rules from a tab opened before another save are refused, and save after a reload', async () => {
    const forget = async () => {
      await db.execute(
        sql`delete from setting where key = 'checkin.house_rules'`,
      )
      await db.execute(
        sql`delete from audit_log where subject_id = 'checkin.house_rules'`,
      )
    }
    await forget()
    const v = await visit('/admin/settings', 1440)
    const card = v.page.getByRole('region', { name: 'House rules' })
    await card
      .getByLabel('English', { exact: true })
      .fill('Typed in a stale tab.')
    await card
      .getByLabel('Bulgarian', { exact: true })
      .fill('Написано в стар раздел.')
    // Another tab saved the first rules while this one was open.
    await db.execute(sql`
      insert into setting (key, value) values ('checkin.house_rules',
        '{"version":1,"text":{"en":"Saved elsewhere.","bg":"Запазено другаде."},"highlights":[]}'::jsonb)`)

    await card.getByRole('button', { name: 'Save house rules' }).click()
    await expect
      .poll(() =>
        card
          .getByText(
            'This was changed in another tab or by another save. Reload to see the latest, then save again.',
          )
          .isVisible(),
      )
      .toBe(true)
    const kept = await db.execute<{
      value: { version: number; text: { en: string } }
    }>(sql`select value from setting where key = 'checkin.house_rules'`)
    expect(kept.rows[0].value).toMatchObject({
      version: 1,
      text: { en: 'Saved elsewhere.' },
    })

    await v.page.reload()
    await expect
      .poll(() => card.getByLabel('English', { exact: true }).inputValue())
      .toBe('Saved elsewhere.')
    await card.getByLabel('English', { exact: true }).fill('Seen and changed.')
    await card.getByRole('button', { name: 'Save house rules' }).click()
    await expect
      .poll(() => card.getByText('Saved as version 2.').isVisible())
      .toBe(true)
    await v.context.close()
    await forget()
  })

  test.each(WIDTHS)('renders every group at %i px', async (width) => {
    const v = await visit('/admin/settings', width)
    await expect
      .poll(() =>
        v.page
          .getByRole('heading', { name: 'Stay times and guest links' })
          .count(),
      )
      .toBe(1)
    await expectClean(v, `settings-${width}`)
    await v.context.close()
  })

  test('saves a group, refuses a bad value without storing anything, and audits by key name', async () => {
    const v = await visit('/admin/settings', 1440)
    const stayForm = v.page.getByRole('form', { name: /Stay times/ })
    await stayForm.getByLabel('Check-in time').fill('15:30')
    await stayForm.getByLabel('Check-out time').fill('11:00')
    await stayForm.getByRole('button', { name: /^Save/ }).click()
    await expect
      .poll(() => v.page.getByText('Saved 2 settings.').isVisible())
      .toBe(true)

    const doors = v.page.getByRole('form', { name: /Door codes/ })
    await doors.getByLabel(/PIN length/).fill('3')
    await doors.getByRole('button', { name: /^Save/ }).click()
    await expect
      .poll(() =>
        v.page
          .getByText('Nothing was saved. Check the marked fields.')
          .isVisible(),
      )
      .toBe(true)

    const stored = await db.execute(sql`select key from setting order by key`)
    expect(stored.rows.map((r) => r.key)).toEqual([
      'stay.check_in_time',
      'stay.check_out_time',
    ])
    const audit = await db.execute(
      sql`select subject_id, details from audit_log where action = 'settings_changed' order by subject_id`,
    )
    expect(audit.rows.map((r) => r.subject_id)).toEqual([
      'stay.check_in_time',
      'stay.check_out_time',
    ])
    expect(JSON.stringify(audit.rows)).not.toContain('15:30')
    await v.context.close()
  })

  test('"Send a test alert": no channel is set up in this environment, so both say so, audited; a second press within 30 s waits', async () => {
    const v = await visit('/admin/settings', 320)
    const panel = v.page.getByRole('region', {
      name: 'Test the alert channels',
    })
    await panel.getByRole('button', { name: 'Send a test alert' }).click()
    await expect
      .poll(() =>
        panel
          .getByText('No alert channel is set up, so nothing was sent.')
          .isVisible(),
      )
      .toBe(true)
    expect(await panel.locator('dd').allInnerTexts()).toEqual([
      'Not set up',
      'Not set up',
    ])
    const audit = await db.execute(
      sql`select subject_type, subject_id, details from audit_log where action = 'test_alert_sent'`,
    )
    expect(audit.rows).toEqual([
      {
        subject_type: 'integration',
        subject_id: 'alert_channels',
        details: { telegram: 'not_set_up', email: 'not_set_up' },
      },
    ])
    await expectClean(v, 'settings-test-alert-320')

    await panel.getByRole('button', { name: 'Send a test alert' }).click()
    await expect
      .poll(() => panel.getByText(/A test was sent moments ago/).isVisible())
      .toBe(true)
    expect(
      (
        await db.execute(
          sql`select 1 from audit_log where action = 'test_alert_sent'`,
        )
      ).rows,
    ).toHaveLength(1)
    await v.context.close()
  })

  test('creates a lockbox, keeps its code out of the page until "Show code", then edits it', async () => {
    const v = await visit('/admin/settings', 1440)
    await v.page.getByRole('button', { name: 'Add an access point' }).click()
    const form = v.page
      .getByRole('form')
      .filter({ hasText: 'Add access point' })
    await form.getByLabel('Name').fill('Gate lockbox')
    await form.getByLabel('Kind').selectOption('lockbox')
    await form.getByLabel('How guests get in').selectOption('static_code')
    await form.getByLabel('Code').fill(LOCKBOX_CODE)
    await form.getByLabel('Role').selectOption('fallback')
    await form.getByLabel('Shown to guests').selectOption('arrival_day')
    await form.getByRole('button', { name: 'Add access point' }).click()
    const card = v.page.getByRole('article', { name: 'Gate lockbox' })
    await expect.poll(() => card.isVisible()).toBe(true)
    expect(await v.page.content()).not.toContain(LOCKBOX_CODE)
    await shoot(v.page, 'settings-access-points-1440')

    await card.getByRole('button', { name: 'Show code' }).click()
    await expect
      .poll(() => v.page.getByTestId('lockbox-code').textContent())
      .toBe(LOCKBOX_CODE)
    await card.getByRole('button', { name: 'Hide code' }).click()
    await expect.poll(() => v.page.getByTestId('lockbox-code').count()).toBe(0)
    const reveals = await db.execute(
      sql`select subject_type, details from audit_log where action = 'lockbox_code_revealed'`,
    )
    expect(reveals.rows).toEqual([
      { subject_type: 'access_point', details: {} },
    ])

    await card.getByRole('button', { name: 'Edit Gate lockbox' }).click()
    const edit = card.getByRole('form')
    await edit.getByLabel('Name').fill('Gate lockbox (new)')
    await edit.getByRole('button', { name: 'Save access point' }).click()
    await expect
      .poll(() =>
        v.page.getByRole('article', { name: 'Gate lockbox (new)' }).isVisible(),
      )
      .toBe(true)
    const audit = await db.execute(
      sql`select details from audit_log where action = 'access_point_changed' order by at, id`,
    )
    expect(audit.rows).toHaveLength(2)
    expect(JSON.stringify(audit.rows)).not.toContain(LOCKBOX_CODE)
    expect(v.errors).toEqual([])
    await v.context.close()
  })
  test("saves an apartment's ЕСТИ fields, refuses a bad one without storing anything, and audits field names", async () => {
    const A11_ID = '019b0000-0000-7000-8000-000000000a11'
    const [before] = (
      await db.execute(
        sql`select esti_place_uin, floor, esti_avg_night_price from apartment where id = ${A11_ID}`,
      )
    ).rows as ReadonlyArray<Record<string, unknown> | undefined>
    try {
      const v = await visit('/admin/settings', 320)
      const form = v.page.getByRole('form', {
        name: 'ЕСТИ fields of Apartment A11',
      })
      await form.getByLabel('ЕСТИ place id').fill('PL4411')
      await form.getByLabel('Floor').fill('4')
      await form.getByLabel('Default night price (euro)').fill('95.5')
      await form.getByRole('button', { name: 'Save A11' }).click()
      await expect
        .poll(() => form.getByText(/^Saved \d fields? of A11\.$/).isVisible())
        .toBe(true)
      const stored = await db.execute(
        sql`select esti_place_uin, floor, esti_avg_night_price::text as price from apartment where id = ${A11_ID}`,
      )
      expect(stored.rows[0]).toEqual({
        esti_place_uin: 'PL4411',
        floor: 4,
        price: '95.50',
      })

      await form.getByLabel('Floor').fill('top')
      await form.getByLabel('Default night price (euro)').fill('80')
      await form.getByRole('button', { name: 'Save A11' }).click()
      await expect
        .poll(() =>
          form
            .getByText('Nothing was saved. Check the marked fields.')
            .isVisible(),
        )
        .toBe(true)
      await expectClean(v, 'settings-apartment-esti-320')
      const after = await db.execute(
        sql`select floor, esti_avg_night_price::text as price from apartment where id = ${A11_ID}`,
      )
      expect(after.rows[0]).toEqual({ floor: 4, price: '95.50' })
      const audit = await db.execute(
        sql`select subject_type, subject_id, details from audit_log where action = 'apartment_changed'`,
      )
      expect(audit.rows).toHaveLength(1)
      expect(audit.rows[0]).toMatchObject({
        subject_type: 'apartment',
        subject_id: A11_ID,
      })
      expect(JSON.stringify(audit.rows)).not.toMatch(/PL4411|95/)
      await v.context.close()
    } finally {
      await db.execute(sql`
        update apartment set esti_place_uin = ${before?.esti_place_uin ?? null}, floor = ${before?.floor ?? null},
          esti_avg_night_price = ${before?.esti_avg_night_price ?? null} where id = ${A11_ID}`)
    }
  })
})
