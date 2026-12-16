// Guest problem reports in Chromium against the production build: the guest sends one from /s/<token>/report and
// sees "The host has been told"; the owner sees it on /admin/problems, reads the message (audited) and resolves it,
// which closes its alert too; a report sent without a connection is saved on the phone and sent exactly once when the
// phone is back online. Each page at 320 and 1440 px: no CSP violation, no console error, no sideways scroll, axe
// WCAG 2.2 AA. Made-up text only. Screenshots go to UI_SCREENS_DIR/guest-problems when UI_SCREENS_DIR is set.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Locator, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import { A11_ID } from '../support/insert-stay'
import type { CookieJar } from '../support/cookie-jar'
import {
  auditActions,
  clearGuestData,
  db,
  putSetting,
  seedStay,
} from '../support/guest-pages-seed'
import type { SeededStay } from '../support/guest-pages-seed'
import { addSessionCookies, signInOwner } from '../support/owner-session'
import { serverFnId } from '../support/app-server'
import '../support/locator-matchers'
import { captureErrors, hydrated, settled } from '../support/page-helpers'

const server = inject('server')
const cipher = createFieldCipher(
  keyRingFromEnv({ DATA_KEY_V1: inject('dataKeyV1') }),
)
const WIDTHS = [320, 1440] as const
const HEIGHT = 900
const SCREENS_DIR = process.env.UI_SCREENS_DIR
  ? join(process.env.UI_SCREENS_DIR, 'guest-problems')
  : undefined
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const REPORT_TEXT = 'The radiator in the bedroom stays cold since this morning.'
const OFFLINE_TEXT = 'The kitchen tap drips all the time.'
/** Chromium's own line when a request fails without a connection: expected in the offline test, nothing else. */
const OFFLINE_NOISE =
  /net::ERR_INTERNET_DISCONNECTED|net::ERR_FAILED|Failed to fetch/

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
let duringStay: SeededStay
let offlineStay: SeededStay
let beforeArrival: SeededStay

beforeAll(async () => {
  browser = await chromium.launch()
  jar = await signInOwner(server, '198.51.100.58')
  await clearGuestData()
  await putSetting('stay.check_in_time', '15:00')
  await putSetting('stay.check_out_time', '11:00')
  duringStay = await seedStay({
    arrivalIn: -1,
    departureIn: 2,
    checkedIn: true,
  })
  offlineStay = await seedStay({
    arrivalIn: 0,
    departureIn: 3,
    checkedIn: true,
  })
  beforeArrival = await seedStay({
    arrivalIn: 3,
    departureIn: 5,
    checkedIn: false,
  })
})

afterAll(async () => {
  await browser.close()
  await db.execute(sql`update apartment set wifi_enc=null`)
  await clearGuestData()
  await db.$client.end()
})

interface VisitOptions {
  readonly owner?: boolean
  readonly ignore?: RegExp
}

async function visit(
  path: string,
  width: number,
  options: VisitOptions = {},
): Promise<Visit> {
  const context = await browser.newContext({
    viewport: { width, height: HEIGHT },
  })
  if (options.owner) await addSessionCookies(context, server, jar)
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
  const errors = captureErrors(page, { ignore: options.ignore })
  const response = await page.goto(`${server.url}${path}`)
  expect(response?.status()).toBe(200)
  await hydrated(page)
  return { page, context, errors }
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SCREENS_DIR) return
  await mkdir(SCREENS_DIR, { recursive: true })
  await page.screenshot({
    path: join(SCREENS_DIR, `${name}.png`),
    fullPage: true,
  })
}

async function expectClean({ page, errors }: Visit): Promise<void> {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBe(0)
  expect(await page.evaluate(() => window.__cspViolations ?? [])).toEqual([])
  expect(errors).toEqual([])
}

async function expectAxeClean(page: Page): Promise<void> {
  await settled(page)
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([])
}

interface ReportRow {
  readonly id: string
  readonly category: string
  readonly status: string
  readonly message: string | null
}

/** The stored rows, with the text decrypted: the plaintext column stays empty, the text is in `message_enc`. */
async function reportsOf(stay: SeededStay): Promise<ReportRow[]> {
  const result = await db.execute(
    sql`select id, category, status, message, message_enc from problem_report where stay_id = ${stay.stayId}`,
  )
  const rows = result.rows as unknown as Array<
    ReportRow & { readonly message_enc: string | null }
  >
  return rows.map(({ message_enc: enc, message, ...row }) => {
    expect(message).toBeNull()
    return {
      ...row,
      message:
        enc === null
          ? null
          : cipher.decrypt(
              { table: 'problem_report', column: 'message_enc', rowId: row.id },
              enc,
            ),
    }
  })
}

async function problemAlerts(): Promise<
  Array<{ title: string; body: string; resolved: boolean }>
> {
  const result = await db.execute(
    sql`select title, body, resolved_at is not null as resolved from alert where kind = 'problem_report' order by created_at`,
  )
  return result.rows as unknown as Array<{
    title: string
    body: string
    resolved: boolean
  }>
}

async function fillReport(
  page: Page,
  category: string,
  text: string,
): Promise<void> {
  await page.getByRole('radio', { name: category }).check()
  await page.getByRole('textbox', { name: 'What happened?' }).fill(text)
  await page.getByRole('button', { name: 'Send to the host' }).click()
}

const reportPath = (stay: SeededStay) => `/s/${stay.token}/report`

describe('a guest reports a problem and the owner resolves it', () => {
  test('the home page links to the report page during the stay, not before arrival', async () => {
    const during = await visit(`/s/${duringStay.token}`, 1440)
    await expect(
      during.page.getByRole('link', { name: /Report a problem/ }),
    ).toBeVisible()
    await during.context.close()

    const early = await visit(`/s/${beforeArrival.token}`, 1440)
    expect(
      await early.page.getByRole('link', { name: /Report a problem/ }).count(),
    ).toBe(0)
    await early.context.close()

    const closed = await visit(reportPath(beforeArrival), 320)
    await expect(
      closed.page.getByText('Reporting opens on your arrival day'),
    ).toBeVisible()
    expect(
      await closed.page
        .getByRole('button', { name: 'Send to the host' })
        .count(),
    ).toBe(0)
    await shot(closed.page, 'guest-report-closed-320')
    await expectClean(closed)
    await expectAxeClean(closed.page)
    await closed.context.close()
  })

  test('the guest sends a report and sees "The host has been told"; the alert carries no text', async () => {
    const visitor = await visit(reportPath(duringStay), 1440)
    const { page } = visitor
    await shot(page, 'guest-report-empty-1440')
    await fillReport(page, 'Heating or cooling', REPORT_TEXT)

    await expect(page.getByText('The host has been told')).toBeVisible()
    const list = page.getByRole('list', { name: 'Your reports for this stay' })
    await expect(list.getByText(/Heating or cooling/)).toBeVisible()
    await expect(list.getByText('Open')).toBeVisible()
    await shot(page, 'guest-report-sent-1440')
    await expectClean(visitor)
    await expectAxeClean(page)
    await visitor.context.close()

    const rows = await reportsOf(duringStay)
    expect(rows.map((r) => [r.category, r.status, r.message])).toEqual([
      ['heating_cooling', 'open', REPORT_TEXT],
    ])
    const alerts = await problemAlerts()
    expect(alerts).toHaveLength(1)
    expect(JSON.stringify(alerts)).not.toContain('radiator')
    expect(alerts[0]?.body).toContain('/admin/problems')
  })

  test('the owner sees it first, reads the message (audited) and resolves it with a note', async () => {
    const visitor = await visit('/admin/problems', 1440, { owner: true })
    const { page } = visitor
    const nav = page.getByRole('link', { name: /^Problems/ })
    await expect(nav).toBeVisible()
    expect(await nav.innerText()).toContain('1')

    const open = page.getByRole('list', { name: 'Open problem reports' })
    await expect(open.getByText('Heating or cooling')).toBeVisible()
    expect(await page.getByText(REPORT_TEXT).count()).toBe(0)
    await shot(page, 'admin-problems-open-1440')
    await expectClean(visitor)
    await expectAxeClean(page)

    await open.getByRole('button', { name: 'Read the message' }).click()
    await expect(page.getByText(REPORT_TEXT)).toBeVisible()
    expect(await auditActions()).toContain('problem_report_viewed')

    await open.getByRole('button', { name: 'Resolve…' }).click()
    const note = page.getByRole('textbox', { name: 'Note (optional)' })
    await note.fill('Reset the boiler.')
    const view = await serverFnId('getProblemsView')
    let reloads = 0
    page.on('request', (req) => {
      if (req.url().includes(view)) reloads++
    })
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'))
      document.dispatchEvent(new Event('visibilitychange'))
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', {
          origin: location.origin,
          data: { type: 'owner-inbox', path: '/admin/problems' },
        }),
      )
    })
    await settled(page)
    expect(reloads).toBe(0)
    expect(await note.inputValue()).toBe('Reset the boiler.')
    // A postponed refresh resumes even if the owner cancels the draft.
    await open.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect.poll(() => reloads).toBe(1)
    await settled(page)
    await open.getByRole('button', { name: 'Resolve…' }).click()
    await note.fill('Reset the boiler.')
    await page.getByRole('button', { name: 'Mark resolved' }).click()
    const resolved = page.getByRole('list', {
      name: 'Resolved problem reports',
    })
    await expect(resolved.getByText('Heating or cooling')).toBeVisible()
    await shot(page, 'admin-problems-resolved-1440')
    await expectClean(visitor)
    await expectAxeClean(page)
    await visitor.context.close()

    expect((await reportsOf(duringStay)).map((r) => r.status)).toEqual([
      'resolved',
    ])
    expect((await problemAlerts()).map((a) => a.resolved)).toEqual([true])
    expect(await auditActions()).toContain('problem_resolved')
    expect(JSON.stringify(await auditActions())).not.toContain('boiler')
  })

  test('the guest sees the report as resolved', async () => {
    const visitor = await visit(reportPath(duringStay), 320)
    const list = visitor.page.getByRole('list', {
      name: 'Your reports for this stay',
    })
    await expect(list.getByText('Resolved')).toBeVisible()
    await shot(visitor.page, 'guest-report-resolved-320')
    await expectClean(visitor)
    await expectAxeClean(visitor.page)
    await visitor.context.close()
  })
})

describe('a report sent without a connection', () => {
  test('is saved on the phone, then sent exactly once when the phone is online again', async () => {
    const visitor = await visit(reportPath(offlineStay), 320, {
      ignore: OFFLINE_NOISE,
    })
    const { page, context } = visitor

    await context.setOffline(true)
    await fillReport(page, 'Water', OFFLINE_TEXT)
    await expect(page.getByText('Saved on your phone')).toBeVisible()
    await expect(page.getByText('Waiting on this phone')).toBeVisible()
    await shot(page, 'guest-report-saved-offline-320')
    await expectClean(visitor)
    await expectAxeClean(page)
    expect(await reportsOf(offlineStay)).toEqual([])

    await context.setOffline(false)
    await expect.poll(async () => (await reportsOf(offlineStay)).length).toBe(1)
    await expect(
      page
        .getByRole('list', { name: 'Your reports for this stay' })
        .getByText(/Water/),
    ).toBeVisible()
    expect(await page.getByText('Waiting on this phone').count()).toBe(0)

    // Another page load for the stay finds the outbox empty: nothing is sent twice.
    await page.goto(`${server.url}/s/${offlineStay.token}`)
    await hydrated(page)
    await page.goto(`${server.url}${reportPath(offlineStay)}`)
    await hydrated(page)
    expect(await page.getByText('Waiting on this phone').count()).toBe(0)
    const rows = await reportsOf(offlineStay)
    expect(rows.map((r) => [r.category, r.message])).toEqual([
      ['water', OFFLINE_TEXT],
    ])
    expect((await problemAlerts()).filter((a) => !a.resolved)).toHaveLength(1)
    await expectClean(visitor)
    await context.close()
  })
})

describe('every problem page at both widths', () => {
  test.each(WIDTHS)(
    'the report page and /admin/problems at %i px: clean, no sideways scroll, axe',
    async (width) => {
      const guest = await visit(reportPath(offlineStay), width)
      await expect(
        guest.page.getByRole('heading', { level: 2, name: 'Report a problem' }),
      ).toBeVisible()
      const englishHint = guest.page.locator('.report-door-hint')
      expect(await englishHint.innerText()).toContain('Code not working?')
      expect(await englishHint.innerText()).not.toContain('backup code')
      await expect(englishHint.getByRole('link')).toHaveAttribute(
        'href',
        `/s/${offlineStay.token}/access`,
      )
      await shot(guest.page, `guest-report-${width}`)
      await expectClean(guest)
      await expectAxeClean(guest.page)
      await guest.context.close()

      const bg = await visit(`${reportPath(offlineStay)}?lang=bg`, width)
      const bulgarianHint = bg.page.locator('.report-door-hint')
      expect(await bulgarianHint.innerText()).toContain('Кодът не работи?')
      expect(await bulgarianHint.innerText()).not.toMatch(
        /резервен код|резервният? код/i,
      )
      await expect(bulgarianHint.getByRole('link')).toHaveAttribute(
        'href',
        `/s/${offlineStay.token}/access?lang=bg`,
      )
      await shot(bg.page, `guest-report-bg-${width}`)
      await expectClean(bg)
      await expectAxeClean(bg.page)
      await bg.context.close()

      const owner = await visit('/admin/problems', width, { owner: true })
      await expect(
        owner.page
          .getByRole('list', { name: 'Open problem reports' })
          .getByText('Water'),
      ).toBeVisible()
      await shot(owner.page, `admin-problems-${width}`)
      await expectClean(owner)
      await expectAxeClean(owner.page)
      await owner.context.close()
    },
  )
})

// A guest's phone may hold a report saved by the app as it was before a deploy. It replays it to the id it knew, with
// the input it knew, in the wire form today's client uses. Both are written out here on purpose (not taken from
// function-ids.ts or the validator), so a change to either fails this test.
const SEND_REPORT_ID =
  'ab6349ea46bea88a034a058dc0ed97e1d88ef913d6247c723c151541de52e175'

/** `{ data, context: {} }` in Seroval's JSON form, as the client sends a POST server function's input. */
function queuedPayload(data: Readonly<Record<string, string>>): string {
  const keys = Object.keys(data)
  const node = {
    t: 10,
    i: 0,
    p: {
      k: ['data', 'context'],
      v: [
        {
          t: 10,
          i: 1,
          p: { k: keys, v: keys.map((key) => ({ t: 1, s: data[key] })) },
          o: 0,
        },
        { t: 10, i: 2, p: { k: [], v: [] }, o: 0 },
      ],
    },
    o: 0,
  }
  return JSON.stringify({ t: node, f: 127, m: [] })
}

describe('a report queued on a phone by the app before this build', () => {
  test('is accepted on its frozen id with its old input, and saved once', async () => {
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    const send = () =>
      fetch(`${server.url}/_serverFn/${SEND_REPORT_ID}`, {
        method: 'POST',
        headers: {
          'x-tsr-serverFn': 'true',
          accept: 'application/json',
          'content-type': 'application/json',
          origin: server.origin,
          'sec-fetch-site': 'same-origin',
          'x-real-ip': '198.51.100.77',
        },
        body: queuedPayload({
          token: stay.token,
          clientId: '5b0c7a52-6f0e-4d47-9a8e-3f1f6c2b9d10',
          category: 'wifi',
          message: 'The wifi drops every few minutes.',
        }),
      })

    const first = await send()
    expect(first.status).toBe(200)
    expect(await first.text()).toContain('reported')
    // The outbox replays after a lost answer: the same client id is answered, not saved again.
    const replay = await send()
    expect(replay.status).toBe(200)
    expect(await replay.text()).toContain('already_sent')
    expect((await reportsOf(stay)).map((r) => r.category)).toEqual(['wifi'])
  })
})

async function previewSavedWifi(
  page: Page,
  form: Locator,
  network: string,
  code: string,
) {
  const button = form.getByRole('button', { name: 'Preview QR' })
  expect(await button.isDisabled()).toBe(false)
  expect(
    await form.getByLabel('Wi-Fi password').getAttribute('required'),
  ).toBeNull()
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'POST'),
    button.click(),
  ])
  expect(response.headers()['cache-control']).toBe('no-store')
  expect(await response.text()).not.toContain('password')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(network, { exact: true })).toBeVisible()
  const qr = dialog.getByRole('img', { name: 'Wi-Fi QR code' })
  await expect(qr).toBeVisible()
  await qr.evaluate((image: HTMLImageElement) => image.decode())
  expect(await form.getByLabel('Wi-Fi password').inputValue()).toBe('')
  if (SCREENS_DIR) {
    await mkdir(SCREENS_DIR, { recursive: true })
    await qr.screenshot({ path: join(SCREENS_DIR, `wifi-saved-${code}.png`) })
  }
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.locator('.wifi-qr img').waitFor({ state: 'detached' })
  expect(
    await button.evaluate((element) => element === document.activeElement),
  ).toBe(true)
}

describe('the guest Wi-Fi card', () => {
  const first = { network: 'Garden Suite', password: 'Guest!4;:,"\\ code' }
  const second = { network: 'Тераса 11', password: 'A second room 11!' }
  test('the owner can preview and save both apartments independently without reading back a password', async () => {
    const owner = await visit('/admin/settings#guest-wifi', 1440, {
      owner: true,
    })
    const { page } = owner
    const a = page.getByRole('form', { name: 'Guest Wi-Fi for A10' })
    const b = page.getByRole('form', { name: 'Guest Wi-Fi for A11' })
    for (const [form, details] of [
      [a, first],
      [b, second],
    ] as const) {
      await form.getByLabel('Network name').fill(details.network)
      await form.getByLabel('Wi-Fi password').fill(details.password)
    }
    await a.getByLabel('Network name').fill('Ж'.repeat(17))
    expect(
      await a.getByRole('button', { name: 'Preview QR' }).isDisabled(),
    ).toBe(true)
    await expect(a.getByText(/up to 32 bytes/)).toBeVisible()
    await a.getByLabel('Network name').fill(first.network)
    await a.getByRole('button', { name: 'Preview QR' }).click()
    const preview = page.getByRole('dialog')
    await expect(
      preview.getByRole('img', { name: 'Wi-Fi QR code' }),
    ).toBeVisible()
    await preview.getByRole('button', { name: 'Close' }).click()
    await a.getByRole('button', { name: 'Save Wi-Fi for A10' }).click()
    await expect(a.getByText('Saved Wi-Fi for A10.')).toBeVisible()
    expect(await a.getByLabel('Wi-Fi password').inputValue()).toBe('')
    await previewSavedWifi(page, a, first.network, 'A10')
    expect(await b.getByLabel('Wi-Fi password').inputValue()).toBe(
      second.password,
    )
    await b.getByRole('button', { name: 'Save Wi-Fi for A11' }).click()
    await expect(b.getByText('Saved Wi-Fi for A11.')).toBeVisible()
    await page.reload()
    await hydrated(page)
    expect(await a.getByLabel('Network name').inputValue()).toBe(first.network)
    expect(await b.getByLabel('Network name').inputValue()).toBe(second.network)
    for (const form of [a, b])
      expect(await form.getByLabel('Wi-Fi password').inputValue()).toBe('')
    await a.getByLabel('Network name').fill('Edited network')
    expect(
      await a.getByRole('button', { name: 'Preview QR' }).isDisabled(),
    ).toBe(true)
    await expect(
      a.getByText(/Enter the password for the new network/),
    ).toBeVisible()
    await a.getByLabel('Wi-Fi password').fill('Some replacement')
    await a.getByRole('button', { name: 'Preview QR' }).click()
    await expect(preview.getByText('Edited network')).toBeVisible()
    await expect(preview.locator('svg[role="img"]')).toBeVisible()
    await preview.getByRole('button', { name: 'Close' }).click()
    await a.getByLabel('Wi-Fi password').fill('')
    await a.getByLabel('Network name').fill(first.network)
    await previewSavedWifi(page, a, first.network, 'A10')
    await previewSavedWifi(page, b, second.network, 'A11')
    expect(await page.content()).not.toContain('Guest!4')
    expect(await page.content()).not.toContain(second.password)
    await shot(page, 'wifi-owner-1440')
    if (SCREENS_DIR)
      await page
        .locator('#guest-wifi')
        .screenshot({ path: join(SCREENS_DIR, 'wifi-settings.png') })
    await expectClean(owner)
    await owner.context.close()
  })
  test('copy, reveal, QR and report from the guest’s network at phone width', async () => {
    const visitA = await visit(`/s/${duringStay.token}`, 390)
    const { page, context } = visitA
    await context.grantPermissions(['clipboard-write', 'clipboard-read'])
    const card = page.getByRole('region', { name: 'Guest Wi-Fi' })
    await expect(card.getByText(first.network)).toBeVisible()
    expect(await page.content()).not.toContain(second.password)
    expect(await page.content()).not.toContain(second.network)
    expect(await card.getByText(first.password).count()).toBe(0)
    await shot(page, 'wifi-card-390')
    if (SCREENS_DIR)
      await card.screenshot({ path: join(SCREENS_DIR, 'wifi-card.png') })
    await expectAxeClean(page)
    await card.getByRole('button', { name: 'Copy password' }).click()
    await expect(
      card.getByRole('button', { name: 'Password copied' }),
    ).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      first.password,
    )
    await card.getByRole('button', { name: 'Show QR code' }).click()
    const dialog = page.getByRole('dialog')
    await expect(
      dialog.getByRole('img', { name: 'Wi-Fi QR code' }),
    ).toBeVisible()
    await settled(page)
    await shot(page, 'wifi-code-390')
    if (SCREENS_DIR)
      await dialog.screenshot({ path: join(SCREENS_DIR, 'wifi-qr.png') })
    await expectAxeClean(page)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', { value: undefined }),
    )
    await card.getByRole('button', { name: 'Copy password' }).click()
    await expect(card.getByText(/Copying is blocked/)).toBeVisible()
    await card.getByRole('button', { name: 'Show password' }).click()
    await expect(card.getByText(first.password)).toBeVisible()
    await card.getByRole('button', { name: 'Hide password' }).click()
    expect(await card.getByText(first.password).count()).toBe(0)
    await expectClean(visitA)
    await card.getByRole('link', { name: 'Wi-Fi trouble?' }).click()
    await page.waitForURL(/\/report#wifi$/)
    await hydrated(page)
    await expect
      .poll(() => page.getByRole('radio', { name: 'Wi-Fi' }).isChecked())
      .toBe(true)
    const text = 'The guest network is missing on my phone.'
    await page.getByRole('textbox', { name: 'What happened?' }).fill(text)
    await page.getByRole('button', { name: 'Send to the host' }).click()
    await expect(page.getByText('The host has been told')).toBeVisible()
    expect(
      (await reportsOf(duringStay))
        .filter((row) => row.category === 'wifi')
        .map((row) => row.message),
    ).toEqual([text])
    expect(JSON.stringify(await problemAlerts())).not.toContain(text)
    await expectClean(visitA)
    await context.close()
  })
  test('the other apartment in Bulgarian, a closed window, and a confirmed removal', async () => {
    const early = await visit(`/s/${beforeArrival.token}`, 320)
    expect(await early.page.content()).not.toContain(first.network)
    expect(await early.page.content()).not.toContain('Guest!4')
    await early.context.close()
    const b = await seedStay({
      apartmentId: A11_ID,
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    const guest = await visit(`/s/${b.token}?lang=bg`, 320)
    const { page } = guest
    const card = page.getByRole('region', { name: 'Wi-Fi за гости' })
    await expect(card.getByText(second.network)).toBeVisible()
    expect(await page.content()).not.toContain('Guest!4')
    await card.getByRole('button', { name: 'Покажи паролата' }).click()
    await expect(card.getByText(second.password)).toBeVisible()
    await shot(page, 'wifi-card-bg-320')
    await expectClean(guest)
    await expectAxeClean(page)
    await card.getByRole('button', { name: 'Покажи QR код' }).click()
    await expect(
      page.getByRole('img', { name: 'QR код за Wi-Fi' }),
    ).toBeVisible()
    await settled(page)
    await shot(page, 'wifi-code-bg-320')
    await expectClean(guest)
    await page.keyboard.press('Escape')
    await page.clock.setFixedTime(new Date(Date.now() + 4 * 86400000))
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    )
    await card.waitFor({ state: 'detached' })
    await guest.context.close()
    const owner = await visit('/admin/settings#guest-wifi', 320, {
      owner: true,
    })
    const form = owner.page.getByRole('form', { name: 'Guest Wi-Fi for A11' })
    await previewSavedWifi(owner.page, form, second.network, 'A11-mobile')
    const otherTab = await owner.context.newPage()
    await otherTab.goto(`${server.url}/admin/settings#guest-wifi`)
    await hydrated(otherTab)
    await form.getByRole('button', { name: 'Remove Wi-Fi' }).click()
    await owner.page.getByRole('button', { name: 'Remove details' }).click()
    await expect(form.getByText('Removed Wi-Fi for A11.')).toBeVisible()
    expect(
      await form.getByRole('button', { name: 'Preview QR' }).isDisabled(),
    ).toBe(true)
    const stale = otherTab.getByRole('form', { name: 'Guest Wi-Fi for A11' })
    await stale.getByRole('button', { name: 'Preview QR' }).click()
    await expect(stale.getByText(/changed or is unavailable/)).toBeVisible()
    expect(await otherTab.getByRole('dialog').count()).toBe(0)
    await expectClean(owner)
    await owner.context.close()
    const refreshed = await visit(`/s/${b.token}`, 320)
    expect(await refreshed.page.content()).not.toContain(second.password)
    expect(
      await refreshed.page.getByRole('region', { name: 'Guest Wi-Fi' }).count(),
    ).toBe(0)
    await refreshed.context.close()
    expect(
      (
        await db.execute(
          sql`select code from apartment where wifi_enc is not null`,
        )
      ).rows,
    ).toEqual([{ code: 'A10' }])
  })
})
