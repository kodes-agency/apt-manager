// The guest pages' offline and contact behaviour, in Chromium against the production build:
// - the night contact and the booking-chat line on the access page before check-in, from the arrival day;
// - a throttled address gets 429 with Retry-After for a link that does not open, not 404, while a live link still
//   opens; past the lookup cap every guest read of a live link gets the 429 too; and the phone keeps the saved
//   door-code page on a 429;
// - check-in pages are never saved on the phone, and a stay's saved pages are pruned together 30 days after the last
//   refresh of any of them;
// - the saved access page says "slow or no connection" at the top, with a reload button;
// - the guest pages' own error and not-found screens, in Bulgarian and English.
// Pages reach the server through a small proxy the test controls (no answer, or a 429), as in offline.e2e.test.ts.
import { createServer, request } from 'node:http'
import type { ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import AxeBuilder from '@axe-core/playwright'
import { sql } from 'drizzle-orm'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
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
import { GUEST_FUNCTION_IDS } from '#/server/guest/function-ids'
import { hydrated } from '../support/page-helpers'

const server = inject('server')
const NETWORK_TIMEOUT_MS = 4000 // public/sw.js
const DAY_MS = 86_400_000
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

let browser: Browser
let doorPoint: string
let arrivalDay: SeededStay
let beforeArrivalDay: SeededStay
let duringStay: SeededStay

beforeAll(async () => {
  browser = await chromium.launch()
  await clearGuestData()
  await putSetting('stay.check_in_time', '15:00')
  await putSetting('stay.check_out_time', '11:00')
  await putSetting('contact.emergency_phone', NIGHT_PHONE)
  ;({ door: doorPoint } = await seedStandardPoints())
  arrivalDay = await seedStay({
    arrivalIn: 0,
    departureIn: 2,
    checkedIn: false,
  })
  beforeArrivalDay = await seedStay({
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
})

afterAll(async () => {
  await browser.close()
  await clearGuestData()
  await db.$client.end()
})

const path = (stay: SeededStay, rest = '') => `/s/${stay.token}${rest}`

async function open(
  url: string,
  options: {
    readonly locale?: string
    readonly width?: number
    readonly clockAt?: Date
  } = {},
): Promise<{ readonly page: Page; readonly context: BrowserContext }> {
  const context = await browser.newContext({
    viewport: { width: options.width ?? 390, height: 900 },
    ...(options.locale
      ? {
          locale: options.locale,
          extraHTTPHeaders: { 'accept-language': options.locale },
        }
      : {}),
  })
  const page = await context.newPage()
  if (options.clockAt) await page.clock.install({ time: options.clockAt })
  await page.goto(url)
  await hydrated(page)
  return { page, context }
}

describe('the access page before check-in', () => {
  test('on the arrival day it shows the night contact as a call link and the booking-chat line', async () => {
    const { page, context } = await open(
      `${server.url}${path(arrivalDay, '/access')}`,
    )
    await expect(
      page.getByText('Your door code appears after check-in'),
    ).toBeVisible()
    const call = page.getByRole('link', { name: 'Call the host' })
    await expect(call).toBeVisible()
    expect(await call.getAttribute('href')).toBe('tel:+359888123456')
    await expect(page.getByText(NIGHT_PHONE, { exact: true })).toBeVisible()
    await expect(
      page.getByText(/write to the host in the booking chat/),
    ).toBeVisible()
    // No code yet, so the "Code not working?" dialog is not offered.
    expect(
      await page.getByRole('button', { name: 'Code not working?' }).count(),
    ).toBe(0)
    expect(await page.locator('body').innerText()).not.toContain(DOOR_CODE)
    const axe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    expect(axe.violations.map((v) => v.id)).toEqual([])
    await context.close()
  })

  test('in Bulgarian too', async () => {
    const { page, context } = await open(
      `${server.url}${path(arrivalDay, '/access')}?lang=bg`,
    )
    await expect(
      page.getByRole('link', { name: 'Обадете се на домакина' }),
    ).toBeVisible()
    await expect(page.getByText(/чата на резервацията/)).toBeVisible()
    await context.close()
  })

  test('before the arrival day nothing is added: the booking chat is the channel then', async () => {
    const { page, context } = await open(
      `${server.url}${path(beforeArrivalDay, '/access')}`,
    )
    await expect(
      page.getByText('Your door code appears after check-in'),
    ).toBeVisible()
    expect(
      await page.getByRole('link', { name: 'Call the host' }).count(),
    ).toBe(0)
    expect(await page.getByText(/booking chat/).count()).toBe(0)
    await context.close()
  })

  test('with no night contact set, the booking-chat line still shows and no call link does', async () => {
    await putSetting('contact.emergency_phone', null)
    try {
      const { page, context } = await open(
        `${server.url}${path(arrivalDay, '/access')}`,
      )
      await expect(
        page.getByText(/write to the host in the booking chat/),
      ).toBeVisible()
      expect(
        await page.getByRole('link', { name: 'Call the host' }).count(),
      ).toBe(0)
      await context.close()
    } finally {
      await putSetting('contact.emergency_phone', NIGHT_PHONE)
    }
  })

  test('with a shown door code the page is as before: "Code not working?" carries the number', async () => {
    const { page, context } = await open(
      `${server.url}${path(duringStay, '/access')}`,
    )
    expect(
      await page.getByRole('link', { name: 'Call the host' }).count(),
    ).toBe(0)
    await page.getByRole('button', { name: 'Code not working?' }).click()
    await expect(page.getByRole('dialog').getByText(NIGHT_PHONE)).toBeVisible()
    await context.close()
  })
})

describe('a throttled address', () => {
  test('gets 429 with Retry-After for a dead and a malformed link alike, a dead link before that is 404, and a live link still opens', async () => {
    const load = (address: string, link: string) =>
      fetch(`${server.url}/s/${link}/access`, {
        headers: { 'x-real-ip': address },
      })
    const address = '203.0.113.201'
    const dead = 'C'.repeat(43)
    for (let loads = 0; loads < 10; loads += 1)
      expect((await load(address, dead)).status).toBe(404)
    for (const link of [dead, 'not-a-token']) {
      const response = await load(address, link)
      expect(response.status).toBe(429)
      expect(response.headers.get('retry-after')).toBe('900')
      expect(await response.text()).not.toContain(DOOR_CODE)
    }
    // A live link is a secret the block cannot guess at, so it opens from the throttled address too.
    expect((await load(address, duringStay.token)).status).toBe(200)
    // Another address is not affected.
    expect((await load('203.0.113.202', dead)).status).toBe(404)
  })
})

describe('a live link from an address past the lookup cap', () => {
  // The cap counts every lookup from a blocked address (decision 121), a live link's too. A page opens the link
  // twice (the layout, then the page), so the cap can fall between the two: the page must then answer 429, which the
  // phone's saved copy survives, never the 404 that deletes the stay's saved pages, door code included.
  const CAP = 300 // GUEST_LINK_LOOKUP_LIMITS.maxFailures
  const shellId =
    GUEST_FUNCTION_IDS[
      'src/server/guest/shell.ts--getGuestShell_createServerFn_handler'
    ]

  /** The guest server function input as the page sends it (Seroval's JSON form of `{ data, context }`). */
  const payloadOf = (data: Readonly<Record<string, string>>): string => {
    const keys = Object.keys(data)
    const t = {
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
    return JSON.stringify({ t, f: 127, m: [] })
  }

  const callFn = (
    address: string,
    id: string,
    data: Readonly<Record<string, string>>,
  ) =>
    fetch(`${server.url}/_serverFn/${id}`, {
      method: 'POST',
      headers: {
        'x-tsr-serverFn': 'true',
        accept: 'application/json',
        'content-type': 'application/json',
        origin: server.origin,
        'sec-fetch-site': 'same-origin',
        'x-real-ip': address,
      },
      body: payloadOf(data),
    })

  /** Blocks the address, then spends all but one lookup of its cap on live opens. */
  async function oneLookupUnderTheCap(address: string): Promise<void> {
    const dead = `/s/${'D'.repeat(43)}`
    for (let loads = 0; loads < 10; loads += 1) {
      const response = await fetch(`${server.url}${dead}`, {
        headers: { 'x-real-ip': address },
      })
      expect(response.status).toBe(404)
    }
    for (let opens = 1; opens < CAP; opens += 1) {
      const response = await callFn(address, shellId, {
        token: duringStay.token,
      })
      expect(response.status).toBe(200)
    }
  }

  const expectThrottled = async (response: Response) => {
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('900')
    expect(await response.text()).not.toContain(DOOR_CODE)
  }

  test.each([
    ['access', '/access', '203.0.113.211'],
    ['home', '', '203.0.113.212'],
  ])(
    'the %s page answers 429 with Retry-After when the cap falls between the layout and the page',
    async (_name, rest, address) => {
      await oneLookupUnderTheCap(address)
      await expectThrottled(
        await fetch(`${server.url}${path(duringStay, rest)}`, {
          headers: { 'x-real-ip': address },
        }),
      )
    },
  )

  test('every guest read answers 429 with Retry-After past the cap, with the same body as before', async () => {
    const address = '203.0.113.213'
    await oneLookupUnderTheCap(address)
    const token = duringStay.token
    const reads: ReadonlyArray<readonly [string, Record<string, string>]> = [
      ['shell.ts--getGuestShell', { token }],
      ['home.ts--getGuestHome', { token }],
      ['access.ts--getGuestAccess', { token }],
      ['access.ts--pressCodeNotWorkingFn', { token }],
      ['guides.ts--getGuestGuide', { token, slug: 'welcome' }],
      ['problems.ts--getGuestProblems', { token }],
    ]
    // The last lookup under the cap, then every read is refused.
    expect((await callFn(address, shellId, { token })).status).toBe(200)
    for (const [name, data] of reads) {
      const id =
        GUEST_FUNCTION_IDS[`src/server/guest/${name}_createServerFn_handler`]
      const response = await callFn(address, id, data)
      expect(response.status, name).toBe(429)
      expect(response.headers.get('retry-after'), name).toBe('900')
      expect(await response.text(), name).toContain('unavailable')
    }
  })
})

type Mode = 'pass' | 'hang' | 'throttled'

interface Connection {
  readonly url: string
  readonly set: (mode: Mode) => void
  readonly close: () => void
}

/** A proxy to the server: it passes requests, never answers them (`hang`), or answers 429 (`throttled`). */
async function openConnection(): Promise<Connection> {
  let mode: Mode = 'pass'
  // Requests the proxy leaves unanswered. The browser's HTTP cache lets one request per address wait on another, so
  // a request that hangs for good would hold up the next one: they are dropped when the connection comes back.
  const hung = new Set<ServerResponse>()
  const proxy = createServer((incoming, outgoing) => {
    if (mode === 'hang') {
      hung.add(outgoing)
      return
    }
    if (mode === 'throttled') {
      outgoing.writeHead(429, { 'retry-after': '900' }).end('Try later')
      return
    }
    const upstream = request(
      new URL(incoming.url ?? '/', server.url),
      { method: incoming.method, headers: incoming.headers },
      (reply) => {
        outgoing.writeHead(reply.statusCode ?? 502, reply.headers)
        reply.pipe(outgoing)
      },
    )
    upstream.on('error', () => outgoing.destroy())
    incoming.pipe(upstream)
  })
  await new Promise<void>((resolve) => proxy.listen(0, 'localhost', resolve))
  const { port } = proxy.address() as AddressInfo
  return {
    url: `http://localhost:${port}`,
    set: (next) => {
      mode = next
      if (next !== 'hang') {
        for (const response of hung) response.destroy()
        hung.clear()
      }
    },
    close: () => {
      proxy.close()
      proxy.closeAllConnections()
    },
  }
}

/** The paths of everything the service worker saved. */
function savedEntries(page: Page): Promise<Array<string>> {
  return page.evaluate(async () => {
    const keys = await Promise.all(
      (await caches.keys()).map(async (name) =>
        (await (await caches.open(name)).keys()).map(
          (r) => new URL(r.url).pathname,
        ),
      ),
    )
    return keys.flat()
  })
}

/** Opens the stay's access page through the proxy and waits until the phone has saved it. */
async function visitAndSave(connection: Connection, stay: SeededStay) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
  })
  const page = await context.newPage()
  await page.goto(`${connection.url}${path(stay, '/access')}`)
  await hydrated(page)
  // Saved once the worker has the page; a stay without a code shows no "saved" line, so look in the cache.
  await expect
    .poll(() => savedEntries(page), { timeout: 20_000 })
    .toContain(path(stay, '/access'))
  return { page, context }
}

describe('the saved door-code page on the phone', () => {
  test('a 429 shows the saved copy and does not delete it', async () => {
    const connection = await openConnection()
    const { page, context } = await visitAndSave(connection, duringStay)
    const accessPath = path(duringStay, '/access')
    expect(await savedEntries(page)).toContain(accessPath)

    connection.set('throttled')
    await page.reload()

    await expect(page.locator('.ui-door-code__groups').first()).toBeVisible()
    expect(await savedEntries(page)).toContain(accessPath)
    connection.close()
    await context.close()
  })

  test('check-in pages are not saved', async () => {
    const connection = await openConnection()
    const { page, context } = await visitAndSave(connection, arrivalDay)

    await page.goto(`${connection.url}${path(arrivalDay, '/check-in')}`)
    await hydrated(page)
    await page.getByRole('heading', { level: 1 }).first().waitFor()

    const entries = await savedEntries(page)
    expect(entries).toContain(path(arrivalDay, '/access'))
    expect(entries.filter((entry) => entry.endsWith('/check-in'))).toEqual([])
    connection.close()
    await context.close()
  })

  test('saved pages go 30 days after the stay was last refreshed from the network, together; check-in copies an earlier worker kept go at once', async () => {
    const connection = await openConnection()
    const { page, context } = await visitAndSave(connection, duringStay)
    // A copy an earlier worker saved has only its Date; one this worker saved has its own x-saved-at stamp.
    const legacyStale = '/s/legacy-stale/access'
    const legacyFresh = '/s/legacy-fresh/access'
    const checkIn = '/s/old-worker-link/check-in'
    // A long stay: the home page was refreshed 2 days ago, the access page 40 days ago. Both stay.
    const longHome = '/s/long-stay'
    const longAccess = '/s/long-stay/access'
    // A stay nobody opened for 35 days: every page of it goes, the access page and the home page alike.
    const overHome = '/s/over-stay'
    const overAccess = '/s/over-stay/access'
    // The response's own Date says "today", but the stamp says 40 days: the stamp decides.
    const dateLies = '/s/date-lies/access'
    await page.evaluate(
      async ([pathsJson, dayMs]) => {
        const days = (n: number) => Date.now() - n * Number(dayMs)
        const paths = JSON.parse(String(pathsJson)) as Record<string, string>
        const cache = await caches.open('pages')
        const put = (
          file: string,
          dateAt: number | null,
          stampAt: number | null,
        ) => {
          const headers = new Headers()
          if (dateAt !== null)
            headers.set('date', new Date(dateAt).toUTCString())
          if (stampAt !== null) {
            headers.set('x-saved-at', String(stampAt))
            headers.set('x-access-until', String(days(-1)))
          }
          return cache.put(
            `${location.origin}${file}`,
            new Response('<html></html>', { headers }),
          )
        }
        await put(paths.legacyStale, days(40), null)
        await put(paths.legacyFresh, days(2), null)
        await put(paths.checkIn, days(0), null)
        await put(paths.longHome, days(2), days(2))
        await put(paths.longAccess, days(40), days(40))
        await put(paths.overHome, days(35), days(35))
        await put(paths.overAccess, days(40), days(40))
        await put(paths.dateLies, days(0), days(40))
      },
      [
        JSON.stringify({
          legacyStale,
          legacyFresh,
          checkIn,
          longHome,
          longAccess,
          overHome,
          overAccess,
          dateLies,
        }),
        String(DAY_MS),
      ],
    )
    expect(await savedEntries(page)).toEqual(
      expect.arrayContaining([legacyStale, overAccess, longAccess, dateLies]),
    )

    // Saving a page online prunes the rest.
    await page.reload()
    await expect
      .poll(async () => (await savedEntries(page)).includes(legacyStale))
      .toBe(false)
    const entries = await savedEntries(page)
    expect(entries).not.toContain(checkIn)
    expect(entries).not.toContain(overHome)
    expect(entries).not.toContain(overAccess)
    expect(entries).not.toContain(dateLies)
    expect(entries).not.toContain(legacyFresh)
    expect(entries).toContain(longHome)
    expect(entries).toContain(longAccess)
    expect(entries).toContain(path(duringStay, '/access'))
    connection.close()
    await context.close()
  })

  test('on a slow connection the saved copy shows "slow or no connection" above the code, with a reload that brings the live page', async () => {
    const connection = await openConnection()
    const { page, context } = await visitAndSave(connection, duringStay)

    connection.set('hang')
    const reloadedAt = Date.now()
    await page.reload()
    await expect(page.locator('.ui-door-code__groups').first()).toBeVisible()
    expect(Date.now() - reloadedAt).toBeLessThan(NETWORK_TIMEOUT_MS + 6000)

    const notice = page.locator('.ui-notice', {
      hasText: 'Slow or no connection',
    })
    await expect(notice).toBeVisible()
    const isAbove = await page.evaluate(() => {
      const heading = document.querySelector('.ui-notice')
      const code = document.querySelector('.ui-door-code__groups')
      return (
        heading !== null &&
        code !== null &&
        Boolean(
          heading.compareDocumentPosition(code) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        )
      )
    })
    expect(isAbove).toBe(true)
    await expect(page.getByText(/copy saved earlier/).first()).toBeVisible()

    connection.set('pass')
    await page.getByRole('button', { name: 'Check for a new code' }).click()
    await expect.poll(() => notice.count(), { timeout: 15_000 }).toBe(0)
    await expect(page.locator('.ui-door-code__groups').first()).toBeVisible()
    connection.close()
    await context.close()
  })
})

describe('the guest pages own error and not-found screens', () => {
  test('a page whose reload fails says so in Bulgarian, with a retry that works', async () => {
    // A prepared door code triggers a real route reload. The post-report read is intentionally
    // independent of this error boundary so a network failure keeps the host's number accessible.
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    const grant = await seedGrant({
      stayId: stay.stayId,
      accessPointId: doorPoint,
      pin: '593816',
    })
    await db.execute(
      sql`update access_grant set status = 'creating', confirmed_at = null where id = ${grant}`,
    )
    const { page, context } = await open(
      `${server.url}${path(stay, '/access')}`,
      {
        locale: 'bg-BG',
        clockAt: new Date(),
      },
    )
    await expect(page.getByText('Кодът Ви се подготвя')).toBeVisible()
    const violations: Array<string> = []
    await page.exposeFunction('reportViolation', (text: string) =>
      violations.push(text),
    )
    await page.evaluate(() =>
      document.addEventListener(
        'securitypolicyviolation',
        (event) =>
          void (
            window as unknown as { reportViolation: (t: string) => void }
          ).reportViolation(`${event.violatedDirective} ${event.blockedURI}`),
      ),
    )
    // Let the poll discover the change. Fail the subsequent route reload.
    const readId =
      GUEST_FUNCTION_IDS[
        'src/server/guest/access.ts--getGuestAccess_createServerFn_handler'
      ]
    let polled = false
    await page.route('**/_serverFn/**', (route) => {
      if (!polled && route.request().url().includes(`/_serverFn/${readId}`)) {
        polled = true
        return route.continue()
      }
      return route.fulfill({ status: 500, body: 'boom' })
    })
    await db.execute(
      sql`update access_grant set status = 'confirmed', confirmed_at = now() where id = ${grant}`,
    )
    await page.clock.fastForward(30_000)

    await expect(
      page.getByRole('heading', { name: 'Страницата не можа да се зареди' }),
    ).toBeVisible()
    const text = await page.locator('body').innerText()
    expect(text).not.toContain('boom')
    expect(text).not.toContain('Something went wrong!')
    const retry = page.getByRole('button', { name: 'Опитайте отново' })
    await expect(retry).toBeVisible()
    const axe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    expect(axe.violations.map((v) => v.id)).toEqual([])

    await page.unroute('**/_serverFn/**')
    await retry.click()
    await expect(
      page.getByRole('heading', { name: 'Достъп', level: 1 }),
    ).toBeVisible()
    expect(violations).toEqual([])
    await context.close()
  })

  test('an address under a stay link that is not a page gets the not-found screen, with the way back', async () => {
    const { page, context } = await open(
      `${server.url}${path(duringStay, '/nothing-here')}`,
    )
    await expect(
      page.getByRole('heading', { name: 'There is no such page' }),
    ).toBeVisible()
    const back = page.getByRole('link', { name: 'Back to your stay' })
    expect(await back.getAttribute('href')).toBe(path(duringStay))
    const axe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    expect(axe.violations.map((v) => v.id)).toEqual([])
    await context.close()
  })
})
