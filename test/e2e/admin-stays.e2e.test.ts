// The stays list and the stay page in Chromium against the production build. Each page at 320 and 1440 px: no CSP
// violation, no console error, no sideways scroll, axe WCAG 2.2 AA. The owner's main paths: needs attention, the past
// filter, release access, entering a guest, the audited register, did not arrive and its undo, a refused Replace link
// in plain words, erasing behind the typed word, and dialogs that close with Escape. Made-up people only. Screenshots
// go to UI_SCREENS_DIR/s3-admin-stays when UI_SCREENS_DIR is set.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import { buildAlert } from '#/modules/alerts'
import { raiseAlert } from '#/modules/alerts/index.server'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import { addDays, sofiaDateOf, sofiaWallTime } from '#/shared/sofia-time'
import type { CookieJar } from '../support/cookie-jar'
import { addSessionCookies, signInOwner } from '../support/owner-session'
import { insertStay } from '../support/insert-stay'
import { BOOKING_ID_START } from '../support/e2e-booking-ids'
import { captureErrors, hydrated } from '../support/page-helpers'

const server = inject('server')
const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.from(inject('dataKeyV1'), 'hex') },
})
const WIDTHS = [320, 1440] as const
const HEIGHT = 900
const SCREENS_DIR = process.env.UI_SCREENS_DIR
  ? join(process.env.UI_SCREENS_DIR, 's3-admin-stays')
  : undefined
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const LEAD_NAME = 'Testa Fakeova'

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
let bookingId = BOOKING_ID_START.adminStays

beforeAll(async () => {
  browser = await chromium.launch()
  jar = await signInOwner(server, '198.51.100.43')
})

afterAll(async () => {
  await browser.close()
  await db.$client.end()
})

async function visit(path: string, width: number): Promise<Visit> {
  const context = await browser.newContext({
    viewport: { width, height: HEIGHT },
  })
  await addSessionCookies(context, server, jar)
  const page = await context.newPage()
  page.setDefaultTimeout(5_000)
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
  expect(response?.status()).toBe(200)
  await hydrated(page)
  return { page, context, errors }
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!SCREENS_DIR) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await page.screenshot({
    path: join(SCREENS_DIR, `${name}.png`),
    fullPage: true,
  })
}

async function expectClean(v: Visit, name: string): Promise<void> {
  await shoot(v.page, name)
  const sideways = await v.page.evaluate(() =>
    Math.max(
      0,
      document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  )
  expect(sideways).toBe(0)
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

/** A confirmed A10 stay arriving in `inDays` days, with a made-up lead name and an active link. */
async function seedStay(inDays: number, nights = 2): Promise<string> {
  const stayId = newId()
  bookingId += 1
  const today = sofiaDateOf(new Date())
  const leadNameEnc = cipher.encrypt(
    { table: 'stay', column: 'lead_name_enc', rowId: stayId },
    LEAD_NAME,
  )
  await insertStay(db, {
    id: stayId,
    beds24BookingId: bookingId,
    arrivalOn: addDays(today, inDays),
    departureOn: addDays(today, inDays + nights),
    numAdult: 2,
    leadNameEnc,
  })
  const linkId = newId()
  await db.execute(sql`
    insert into guest_link (id, stay_id, token_hash, expires_at)
    values (${linkId}, ${stayId}, ${linkId.replaceAll('-', '').padEnd(64, '0')}, now() + interval '30 days')`)
  return stayId
}

async function auditActions(stayId: string): Promise<string[]> {
  const result = await db.execute(
    sql`select action from audit_log where subject_id = ${stayId} order by at, id`,
  )
  return result.rows.map((row) => String(row.action))
}

let upcoming: string
let alerted: string
let past: string

beforeAll(async () => {
  upcoming = await seedStay(3)
  alerted = await seedStay(1)
  past = await seedStay(-30)
  const today = sofiaDateOf(new Date())
  // The actual five-minute check runs in the test server. Keep the unopened link due
  // across a tick and exercise two different sets of actions on the same stay.
  await db.execute(
    sql`update guest_link set written_at = now() - interval '3 days' where stay_id = ${alerted}`,
  )
  for (const kind of ['link_not_opened', 'code_not_working'] as const) {
    const built = buildAlert(
      {
        kind,
        stay: {
          id: alerted,
          beds24BookingId: bookingId - 1,
          apartmentCode: 'A10',
          arrivalOn: addDays(today, 1),
          departureOn: addDays(today, 3),
        },
      },
      {
        now: new Date(),
        adminOrigin: server.origin,
        linkFailureUrgentHours: 72,
      },
    )
    if (!built.ok) throw new Error('test alert refused')
    await raiseAlert(db, built.value, new Date())
  }
})

describe('the stays list', () => {
  test.each(WIDTHS)('at %i px', async (width) => {
    const v = await visit('/admin', width)
    const { page } = v
    await expect
      .poll(() =>
        page.getByRole('heading', { name: 'Stays', level: 1 }).isVisible(),
      )
      .toBe(true)
    const flagged = page
      .getByRole('list', { name: 'Reservations', exact: true })
      .getByRole('link', { name: /Needs attention/ })
    expect(
      await flagged.evaluateAll((links) =>
        links.map((a) => a.getAttribute('href')),
      ),
    ).toContain(`/admin/stays/${alerted}`)
    const attention = page.getByRole('region', { name: /Needs attention/ })
    await expect
      .poll(() => attention.getByText('Open alert').first().isVisible())
      .toBe(true)
    expect(
      await page.locator(`a[href="/admin/stays/${upcoming}"]`).count(),
    ).toBeGreaterThan(0)
    expect(await page.locator(`a[href="/admin/stays/${past}"]`).count()).toBe(0)
    expect(await page.getByText(LEAD_NAME).first().isVisible()).toBe(true)
    await expectClean(v, `list-${width}`)
    await v.context.close()
  })

  test('past stays sit behind the filter', async () => {
    const v = await visit('/admin?show=past', 1440)
    await expect
      .poll(() =>
        v.page.getByRole('heading', { name: 'Past stays' }).isVisible(),
      )
      .toBe(true)
    expect(
      await v.page.locator(`a[href="/admin/stays/${past}"]`).count(),
    ).toBeGreaterThan(0)
    expect(
      await v.page
        .getByRole('link', { name: 'Past' })
        .getAttribute('aria-current'),
    ).toBe('page')
    await expectClean(v, 'list-past-1440')
    await v.context.close()
  })
})

describe('the stay page', () => {
  test.each(WIDTHS)('at %i px', async (width) => {
    const v = await visit(`/admin/stays/${alerted}`, width)
    await expect
      .poll(() => v.page.getByRole('heading', { level: 1 }).textContent())
      .toContain('A10')
    const alerts = v.page.getByRole('region', { name: 'Open alerts' })
    expect(await alerts.isVisible()).toBe(true)
    // The scheduled job can add further alerts at any time. Check each alert's own controls.
    const unopened = alerts
      .getByRole('listitem')
      .filter({ hasText: 'Guest link not opened' })
    expect(await unopened.isVisible()).toBe(true)
    expect(
      await unopened.getByRole('button', { name: 'Acknowledge' }).count(),
    ).toBe(0)
    expect(
      await unopened.getByText('Clears by itself when fixed.').isVisible(),
    ).toBe(true)
    expect(
      await unopened.getByRole('button', { name: 'Resolve' }).count(),
    ).toBe(0)
    const urgent = alerts
      .getByRole('listitem')
      .filter({ hasText: 'Guest says the code does not work' })
    expect(
      await urgent.getByRole('button', { name: 'Acknowledge' }).isVisible(),
    ).toBe(true)
    expect(
      await urgent.getByRole('button', { name: 'Resolve' }).isVisible(),
    ).toBe(true)
    // The test server has no SwitchBot: no code action, and a note says why.
    expect(
      await v.page.getByRole('button', { name: 'New door code' }).count(),
    ).toBe(0)
    expect(
      await v.page.getByText(/SwitchBot is not connected/).isVisible(),
    ).toBe(true)
    await expectClean(v, `detail-${width}`)
    await v.context.close()
  })

  test('an unknown stay says so', async () => {
    const v = await visit(`/admin/stays/${newId()}`, 1440)
    await expect
      .poll(() => v.page.getByText('This stay is not here').isVisible())
      .toBe(true)
    await v.context.close()
  })

  test('the owner releases access, enters the lead guest and reads the logged register', async () => {
    const v = await visit(`/admin/stays/${upcoming}`, 1440)
    const { page } = v

    await page.getByRole('button', { name: 'Release access' }).click()
    const release = page.getByRole('dialog', {
      name: 'Release access without check-in?',
    })
    await release
      .getByLabel('Note for yourself (optional)')
      .fill('Guest phoned')
    await release.getByRole('button', { name: 'Release access' }).click()
    await expect
      .poll(() => page.getByText(/^Access released\./).isVisible())
      .toBe(true)

    await page.getByRole('button', { name: 'Enter a guest' }).click()
    const form = page.getByRole('form', { name: 'Enter a guest' })
    await form.getByLabel('First name').fill('Testa')
    await form.getByLabel('Last name').fill('Fakeova')
    await form.getByLabel('Date of birth').fill('1990-02-03')
    await form.getByText('Female', { exact: true }).click()
    await form.getByLabel('Citizenship').selectOption('DE')
    await form.getByLabel('Document type').selectOption('PAS')
    await form.getByLabel('Document number').fill('X1234567')
    await form.getByLabel('Document country').selectOption('DE')
    await form.getByLabel('Date of issue', { exact: true }).fill('2020-01-01')
    expect(await form.getByLabel('This is the lead guest').isChecked()).toBe(
      true,
    )
    await form.getByRole('button', { name: 'Save guest' }).click()
    await expect
      .poll(() => page.getByText('Guest saved.').isVisible())
      .toBe(true)
    await expect
      .poll(() =>
        page.getByRole('rowheader', { name: /Testa F\./ }).isVisible(),
      )
      .toBe(true)
    await shoot(page, 'detail-guest-entered-1440')

    await page.getByRole('button', { name: 'Show the register' }).click()
    await page
      .getByRole('dialog', { name: 'Show every ID field?' })
      .getByRole('button', { name: 'Show the register' })
      .click()
    const register = page.getByRole('region', { name: 'Register' })
    await expect
      .poll(() => register.getByText('X1234567', { exact: false }).isVisible())
      .toBe(true)
    expect(await register.getByText('Wed 1 Jan 2020').isVisible()).toBe(true)
    // Rows logged against the stay; the guest's own entry row is logged against the guest.
    expect(await auditActions(upcoming)).toEqual(
      expect.arrayContaining([
        'access_released',
        'check_in_completed',
        'guest_data_viewed',
      ]),
    )
    expect(v.errors).toEqual([])
    await v.context.close()
  })

  test('did not arrive and its undo; Replace link refused in plain words', async () => {
    const v = await visit(`/admin/stays/${alerted}`, 1440)
    const { page } = v

    await page.getByRole('button', { name: 'Did not arrive' }).click()
    const ask = page.getByRole('dialog', { name: 'Mark as did not arrive?' })
    await expect.poll(() => ask.isVisible()).toBe(true)
    expect(await ask.textContent()).toContain(
      'The door code is removed from the keypad',
    )
    await ask.getByRole('button', { name: 'Keep the stay as it is' }).click()
    await expect.poll(() => ask.isVisible()).toBe(false)
    expect(await auditActions(alerted)).not.toContain('stay_marked_no_show')

    await page.getByRole('button', { name: 'Did not arrive' }).click()
    await ask.getByRole('button', { name: 'Did not arrive' }).click()
    await expect
      .poll(() => page.getByText(/^Marked as did not arrive/).isVisible())
      .toBe(true)
    expect(await auditActions(alerted)).toContain('stay_marked_no_show')
    await page.getByRole('button', { name: 'Undo “did not arrive”' }).click()
    await expect.poll(() => page.getByText(/is undone/).isVisible()).toBe(true)

    await page.getByRole('button', { name: 'Replace link' }).click()
    const dialog = page.getByRole('dialog', { name: 'Replace the guest link?' })
    await dialog.getByRole('button', { name: 'Replace link' }).click()
    // The test server has no GUEST_ORIGIN: the refusal says so in words.
    await expect
      .poll(() => page.getByText(/GUEST_ORIGIN\) is not set/).isVisible())
      .toBe(true)
    expect(v.errors).toEqual([])
    await v.context.close()
  })

  test('the owner resolves an event alert on the stay page, and it is logged', async () => {
    const today = sofiaDateOf(new Date())
    const built = buildAlert(
      {
        kind: 'code_not_working',
        stay: {
          id: upcoming,
          beds24BookingId: 1,
          apartmentCode: 'A10',
          arrivalOn: addDays(today, 3),
          departureOn: addDays(today, 5),
        },
      },
      {
        now: new Date(),
        adminOrigin: server.origin,
        linkFailureUrgentHours: 72,
      },
    )
    if (!built.ok) throw new Error('test alert refused')
    const { alert } = await raiseAlert(db, built.value, new Date())
    const v = await visit(`/admin/stays/${upcoming}`, 1440)
    const { page } = v

    await page.getByRole('button', { name: 'Resolve' }).click()
    await expect.poll(() => page.getByText('Resolved.').isVisible()).toBe(true)
    await expect
      .poll(() => page.getByRole('button', { name: 'Resolve' }).count())
      .toBe(0)
    const logged = await db.execute(
      sql`select subject_type, details from audit_log where action = 'alert_resolved' and subject_id = ${alert.id}`,
    )
    expect(logged.rows).toEqual([
      { subject_type: 'alert', details: { kind: 'code_not_working' } },
    ])
    expect(v.errors).toEqual([])
    await v.context.close()
  })

  test('a destructive dialog closes with Escape and gives focus back; erasing needs the typed word', async () => {
    const v = await visit(`/admin/stays/${alerted}`, 1440)
    const { page } = v

    const opener = page.getByRole('button', { name: 'Erase guest data now' })
    await opener.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', {
      name: 'Erase this stay’s guest data?',
    })
    await expect.poll(() => dialog.isVisible()).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => dialog.isVisible()).toBe(false)
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.textContent ?? ''),
      )
      .toBe('Erase guest data now')

    await opener.click()
    const erase = dialog.getByRole('button', { name: 'Erase now' })
    expect(await erase.isDisabled()).toBe(true)
    await dialog.getByLabel('Type ERASE to confirm').fill('ERASE')
    expect(await erase.isDisabled()).toBe(false)
    await shoot(page, 'detail-erase-dialog-1440')
    await erase.click()
    await expect
      .poll(() =>
        page
          .getByText(/^Erased what the law does not ask us to keep/)
          .isVisible(),
      )
      .toBe(true)
    expect(await auditActions(alerted)).toContain('guest_data_erased')
    expect(v.errors).toEqual([])
    await v.context.close()
  })
})

describe('the times form', () => {
  test('says when an override was stored for another day than the booked one', async () => {
    const stayId = await seedStay(5)
    const departureOn = addDays(sofiaDateOf(new Date()), 7)
    // An override from before the booked-day rule: 00:30 on the day after departure.
    await db.execute(sql`
      update stay set times_overridden = true,
        check_out_at = ${sofiaWallTime(addDays(departureOn, 1), '00:30').toISOString()}
      where id = ${stayId}`)
    const v = await visit(`/admin/stays/${stayId}`, 1440)
    const notes = v.page.getByText(/; saving keeps the booked day\.$/)
    await expect.poll(() => notes.count()).toBe(1)
    expect(await notes.textContent()).toMatch(
      /^Stored for \w{3} \d{1,2} \w{3};/,
    )
    expect(v.errors).toEqual([])
    await v.context.close()
  })
})

describe('when a call fails', () => {
  test('an action after the session ended says so and offers "Sign in again"', async () => {
    const stayId = await seedStay(5)
    const v = await visit(`/admin/stays/${stayId}`, 1440)
    const { page } = v
    await expect
      .poll(() => page.getByRole('heading', { level: 1 }).textContent())
      .toContain('A10')
    await v.context.clearCookies()
    await page.getByRole('button', { name: 'Save the times' }).click()
    await expect
      .poll(() => page.getByText(/^Your session has ended/).isVisible())
      .toBe(true)
    expect(await page.getByText(/could not be reached/).count()).toBe(0)
    const signIn = page.getByRole('link', { name: 'Sign in again' })
    expect(await signIn.getAttribute('href')).toBe('/admin/login')
    await shoot(page, 'detail-session-ended-1440')
    await v.context.close()
  })

  test('a page whose loader fails shows plain words and a retry, never the raw error', async () => {
    const context = await browser.newContext({
      viewport: { width: 320, height: HEIGHT },
    })
    await addSessionCookies(context, server, jar)
    const page = await context.newPage()
    page.setDefaultTimeout(5_000)
    await page.goto(`${server.url}/admin/stays/${'x'.repeat(80)}`)
    await expect
      .poll(() => page.getByText('This page could not load').isVisible())
      .toBe(true)
    await expect
      .poll(() => page.getByRole('button', { name: 'Try again' }).isVisible())
      .toBe(true)
    const text = (await page.locator('main').textContent()) ?? ''
    expect(text).toContain('The server could not do this just now')
    expect(text).not.toMatch(/too_big|Too big|ZodError|stayId|Show error/i)
    await shoot(page, 'detail-load-failed-320')
    await context.close()
  })
})
