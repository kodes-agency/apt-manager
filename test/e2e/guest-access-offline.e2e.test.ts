// The guest access page in Chromium against the production build with no connection: the saved copy still shows the
// code and the night contact (the browser reaches the server through a proxy the test closes). After check-in a visit
// to the home page alone saves the whole stay (decision 169): the access page and a guide never opened online show
// with no connection; a guide no longer open is dropped, and a list naming another stay's pages saves none of them.
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { sql } from 'drizzle-orm'
import {
  getOrCreateCheckIn,
  markCheckInCompleted,
} from '#/modules/check-in/index.server'
import {
  addBlock,
  createGuide,
  deleteGuide,
  publishGuide,
  unpublishGuide,
} from '#/modules/guides/index.server'
import type { BrowserContext, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import { updateApartmentWifi } from '#/modules/stays/index.server'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import { A10_ID } from '../support/insert-stay'
import {
  LOCKBOX_CODE,
  NIGHT_PHONE,
  db,
  seedGrant,
  seedStay,
} from '../support/guest-pages-seed'
import type { SeededStay } from '../support/guest-pages-seed'
import '../support/locator-matchers'
import {
  server,
  HEIGHT,
  browser,
  duringStay,
  doorPoint,
  path,
  startSuite,
  endSuite,
  expectAxeClean,
  shot,
  WIDTHS,
} from './guest-home-access.test-support'
import type { VisitOptions } from './guest-home-access.test-support'

beforeAll(startSuite)
afterAll(endSuite)

const GUIDE_TITLE = 'Late arrival notes'
const GUIDE_TEXT = 'The lift is on the left past the mailboxes.'

/** A published shared guide, open once the guest is checked in; deleted by the test that made it. */
async function seedAfterCheckInGuide(): Promise<{ id: string; slug: string }> {
  const made = await createGuide(db, {
    title: { en: GUIDE_TITLE, bg: '' },
    category: 'building',
    apartmentId: null,
    visibility: 'after_check_in',
    sortOrder: 0,
  })
  if (!made.ok) throw new Error('the guide was refused')
  const block = { type: 'text', content: { body: { en: GUIDE_TEXT, bg: '' } } }
  if (!(await addBlock(db, made.value.id, block)).ok)
    throw new Error('the guide block was refused')
  if (!(await publishGuide(db, made.value.id, new Date())).ok)
    throw new Error('the guide did not publish')
  return made.value
}

/** Screenshots at the narrow and wide widths (only when UI_SCREENS_DIR is set). */
async function shotAtEachWidth(page: Page, name: string): Promise<void> {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: HEIGHT })
    await shot(page, `${name}-${width}`)
  }
}

/** The paths of the pages saved on the phone (the worker's "pages" cache). */
function savedPaths(page: Page): Promise<Array<string>> {
  return page.evaluate(async () =>
    (await (await caches.open('pages')).keys()).map(
      (saved) => new URL(saved.url).pathname,
    ),
  )
}

function requestStaySave(page: Page, paths: string[]): Promise<unknown> {
  return page.evaluate(async (pages) => {
    const { active } = await navigator.serviceWorker.ready
    const id = crypto.randomUUID()
    return new Promise<unknown>((resolve) => {
      function onMessage(event: MessageEvent<{ id: string }>) {
        if (event.data.id !== id) return
        navigator.serviceWorker.removeEventListener('message', onMessage)
        resolve(event.data)
      }
      navigator.serviceWorker.addEventListener('message', onMessage)
      active?.postMessage({ type: 'save-stay', id, pages })
    })
  }, paths)
}

// The browser reaches the server through a small proxy the test can close: no connection, as in airplane mode.
async function openConnection(holdGuideScript?: () => Promise<void>): Promise<{
  readonly url: string
  readonly cut: () => void
}> {
  const proxy = createServer((incoming, outgoing) => {
    const upstream = request(
      new URL(incoming.url ?? '/', server.url),
      { method: incoming.method, headers: incoming.headers },
      (reply) => {
        const send = () => {
          outgoing.writeHead(reply.statusCode ?? 502, reply.headers)
          reply.pipe(outgoing)
        }
        if (
          holdGuideScript &&
          incoming.url?.startsWith('/assets/guides._slug-')
        ) {
          void holdGuideScript().then(send)
        } else send()
      },
    )
    upstream.on('error', () => outgoing.destroy())
    incoming.pipe(upstream)
  })
  await new Promise<void>((resolve) => proxy.listen(0, 'localhost', resolve))
  const { port } = proxy.address() as AddressInfo
  return {
    url: `http://localhost:${port}`,
    cut: () => {
      proxy.close()
      proxy.closeAllConnections()
    },
  }
}

describe('without a connection', () => {
  test('Home keeps Wi-Fi and the QR code offline until check-out, then drops the whole saved response', async () => {
    const cipher = createFieldCipher(
      keyRingFromEnv({ DATA_KEY_V1: inject('dataKeyV1') }),
    )
    const wifi = { network: 'Demo Guest', password: 'An offline example!' }
    const connection = await openConnection()
    const context = await browser.newContext()
    try {
      expect((await updateApartmentWifi(db, cipher, A10_ID, wifi)).ok).toBe(
        true,
      )
      const page = await context.newPage()
      const url = connection.url + path(duringStay)
      const reply = await page.goto(url)
      expect(Number(reply?.headers()['x-wifi-until'])).toBeGreaterThan(
        Date.now(),
      )
      await expect
        .poll(() => savedPaths(page), SAVE_WAIT)
        .toContain(path(duringStay))
      connection.cut()
      const offline = await context.newPage()
      await offline.goto(url)
      const card = offline.getByRole('region', { name: 'Guest Wi-Fi' })
      await expect(card.getByText(wifi.network)).toBeVisible()
      await card.getByRole('button', { name: 'Show QR code' }).click()
      await expect(
        offline.getByRole('img', { name: 'Wi-Fi QR code' }),
      ).toBeVisible()
      await offline.close()
      await page.evaluate(async (key) => {
        const cache = await caches.open('pages')
        const copy = await cache.match(key, { ignoreVary: true })
        if (!copy) throw new Error('Missing saved Home')
        const headers = new Headers(copy.headers)
        headers.set('x-wifi-until', '1')
        await cache.put(key, new Response(await copy.text(), { headers }))
      }, url)
      const expired = await context.newPage()
      await expect(expired.goto(url)).rejects.toThrow()
      expect(await savedPaths(page)).not.toContain(path(duringStay))
    } finally {
      connection.cut()
      await context.close()
      await updateApartmentWifi(db, cipher, A10_ID, null)
    }
  })

  test('checkout hides codes on resume and a stale or unversioned offline page cannot replay them', async () => {
    const connection = await openConnection()
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      const url = connection.url + path(duringStay, '/access')
      const reply = await page.goto(url)
      const until = Number(reply?.headers()['x-access-until'])
      expect(until).toBeGreaterThan(Date.now())
      await expect(
        page.getByText(/saved on your phone and opens/i),
      ).toBeVisible({ timeout: 20000 })
      await expect(page.locator('.ui-door-code').first()).toBeVisible()
      await page.clock.setFixedTime(new Date(until))
      await page.evaluate(() => window.dispatchEvent(new Event('pageshow')))
      await expect
        .poll(() => page.locator('.ui-door-code, .guest-plain-code').count())
        .toBe(0)
      connection.cut()
      for (const [address, expiry] of [
        [url, '1'],
        [url, null],
        [url.replace(/access$/, 'Access'), null],
      ] as const) {
        await page.evaluate(
          async ({ url: key, expiry: deadline }) => {
            const cache = await caches.open('pages')
            const headers = new Headers({ 'Content-Type': 'text/html' })
            if (deadline) headers.set('x-access-until', deadline)
            await cache.put(
              key,
              new Response('old access content', { headers }),
            )
          },
          { url: address, expiry },
        )
        const offlineTab = await context.newPage()
        await expect(offlineTab.goto(address)).rejects.toThrow()
        await offlineTab.close()
        expect(await savedPaths(page)).not.toContain(new URL(address).pathname)
      }
    } finally {
      connection.cut()
      await context.close()
    }
  })

  test('the saved access page still shows the code and, in "Code not working?", the night contact', async () => {
    const connection = await openConnection()
    const context = await browser.newContext({
      viewport: { width: 390, height: HEIGHT },
    })
    const page = await context.newPage()
    await page.goto(`${connection.url}${path(duringStay, '/access')}`)
    await expect(page.getByText(/saved on your phone and opens/i)).toBeVisible({
      timeout: 20_000,
    })
    connection.cut()
    await page.reload()
    await expect(page.locator('.ui-door-code__groups').first()).toBeVisible()
    await page.getByRole('button', { name: 'Code not working?' }).click()
    await expect(page.getByRole('dialog').getByText(NIGHT_PHONE)).toBeVisible()
    await page
      .getByRole('dialog')
      .getByRole('button', {
        name: 'Tell the host and check for another way in',
      })
      .click()
    await expect(
      page.getByRole('dialog').getByText(/call the number above/i),
    ).toBeVisible()
    await context.close()
  })

  test('a door code that arrives while the page is open is in the saved copy', async () => {
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    const grant = await seedGrant({
      stayId: stay.stayId,
      accessPointId: doorPoint,
      pin: '618204',
    })
    // Still being made at the lock: the page says the code is being prepared and checks again every 30 seconds.
    await db.execute(
      sql`update access_grant set status = 'creating', confirmed_at = null where id = ${grant}`,
    )
    const connection = await openConnection()
    const { page, context } = await openSaved(connection, stay, {
      clockAt: new Date(),
    })
    await expect(page.getByText('Your code is being prepared')).toBeVisible()

    await db.execute(
      sql`update access_grant set status = 'confirmed', confirmed_at = now() where id = ${grant}`,
    )
    await page.clock.fastForward(30_000)
    await expect(page.locator('.ui-door-code__groups').first()).toBeVisible()
    await expect
      .poll(() => savedCopyHas(page, 'ui-door-code__groups'), SAVE_WAIT)
      .toBe(true)

    connection.cut()
    await page.reload()
    const digits = await page
      .locator('.ui-door-code__groups')
      .first()
      .innerText()
    expect(digits.replace(/\s+/g, '')).toBe('618204')
    await context.close()
  })

  test('the backup code shown by "Code not working?" is in the saved copy', async () => {
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    await seedGrant({
      stayId: stay.stayId,
      accessPointId: doorPoint,
      pin: '402716',
    })
    const connection = await openConnection()
    const { page, context } = await openSaved(connection, stay, {
      reducedMotion: 'reduce',
    })
    await page.getByRole('button', { name: 'Code not working?' }).click()
    await page
      .getByRole('dialog')
      .getByRole('button', {
        name: 'Tell the host and check for another way in',
      })
      .click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Show the backup code' })
      .click()
    await expect(page.locator('#backup-code')).toBeVisible()
    await expect
      .poll(() => savedCopyHas(page, 'id="backup-code"'), SAVE_WAIT)
      .toBe(true)

    connection.cut()
    await page.reload()
    const backupDigits = await page
      .locator('#backup-code .ui-door-code__groups')
      .innerText()
    expect(backupDigits.replace(/\s+/g, '')).toBe(LOCKBOX_CODE)
    await context.close()
  })
})

describe('the whole stay after check-in', () => {
  test('an interrupted update keeps the pages but cannot confirm a newly listed guide', async () => {
    const connection = await openConnection()
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      await page.goto(connection.url + path(duringStay))
      await expect.poll(() => savedStayCount(page), SAVE_WAIT).toBe(1)
      connection.cut()
      const reply = await requestStaySave(page, [
        path(duringStay),
        path(duringStay, '/access'),
        path(duringStay, '/guides/new-guide'),
      ])
      expect(reply).toMatchObject({ type: 'save-stay-result', saved: false })
      expect(await savedStayCount(page)).toBe(0)
      await page.goto(connection.url + path(duringStay, '/access'))
      await expect(page.locator('.ui-door-code__groups').first()).toBeVisible()
    } finally {
      connection.cut()
      await context.close()
    }
  })

  test('the first stay save replaces an access page opened just before check-in', async () => {
    const stay = await seedStay({ arrivalIn: -1, departureIn: 2 })
    await seedGrant({
      stayId: stay.stayId,
      accessPointId: doorPoint,
      pin: '316947',
    })
    const connection = await openConnection()
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      const access = path(stay, '/access')
      await page.goto(connection.url + access)
      await expect.poll(() => savedPaths(page), SAVE_WAIT).toContain(access)
      expect(await savedCopyHas(page, 'ui-door-code__groups')).toBe(false)
      const checkIn = await getOrCreateCheckIn(db, stay.stayId, {
        locale: 'en',
      })
      await markCheckInCompleted(db, checkIn.id, {
        completedBy: 'guest',
        at: new Date(),
      })
      await page.goto(connection.url + path(stay))
      await expect.poll(() => savedStayCount(page), SAVE_WAIT).toBe(1)
      connection.cut()
      await page.goto(connection.url + access)
      await expect(page.locator('.ui-door-code__groups').first()).toBeVisible()
      const digits = await page
        .locator('.ui-door-code__groups')
        .first()
        .innerText()
      expect(digits.replace(/\s+/g, '')).toBe('316947')
    } finally {
      connection.cut()
      await context.close()
    }
  })

  test('access reports the whole stay without a reload when a slower guide finishes saving', async () => {
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    await seedGrant({
      stayId: stay.stayId,
      accessPointId: doorPoint,
      pin: '583920',
    })
    const guide = await seedAfterCheckInGuide()
    let releaseScript: () => void = () => undefined
    const script = new Promise<void>((resolve) => {
      releaseScript = resolve
    })
    let waiting = false
    const connection = await openConnection(() => {
      waiting = true
      return script
    })
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      await page.goto(connection.url + path(stay))
      await expect.poll(() => waiting, SAVE_WAIT).toBe(true)
      await page.goto(connection.url + path(stay, '/access'))
      await expect(
        page.getByText(/This page is saved on your phone/),
      ).toBeVisible(SAVE_WAIT)
      expect(await savedStayCount(page)).toBe(0)
      releaseScript()
      await expect(
        page.getByText(/Your whole stay is saved on your phone/),
      ).toBeVisible()
      connection.cut()
      await page.goto(connection.url + path(stay, `/guides/${guide.slug}`))
      await expect(page.getByText(GUIDE_TEXT)).toBeVisible()
    } finally {
      releaseScript()
      connection.cut()
      await context.close()
      await deleteGuide(db, guide.id)
    }
  })

  test('a visit to the home page alone saves the access page and a guide never opened, which show with no connection', async () => {
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    await seedGrant({
      stayId: stay.stayId,
      accessPointId: doorPoint,
      pin: '583920',
    })
    const guide = await seedAfterCheckInGuide()
    let releaseScript: () => void = () => undefined
    const script = new Promise<void>((resolve) => {
      releaseScript = resolve
    })
    let waitingForScript = false
    try {
      const connection = await openConnection(() => {
        waitingForScript = true
        return script
      })
      const context = await browser.newContext({
        viewport: { width: 390, height: HEIGHT },
      })
      const page = await context.newPage()
      await page.goto(`${connection.url}${path(stay)}`)
      // Interrupting the connection as soon as the guide appears in the cache
      // must not strand its route script on the network.
      await expect.poll(() => waitingForScript, SAVE_WAIT).toBe(true)
      expect(await savedPaths(page)).not.toContain(
        path(stay, `/guides/${guide.slug}`),
      )
      releaseScript()
      await expect
        .poll(() => savedPaths(page), SAVE_WAIT)
        .toEqual(
          expect.arrayContaining([
            path(stay),
            path(stay, '/access'),
            path(stay, `/guides/${guide.slug}`),
          ]),
        )

      connection.cut()
      await page.goto(`${connection.url}${path(stay, `/guides/${guide.slug}`)}`)
      await expect(
        page.getByRole('heading', { level: 1, name: GUIDE_TITLE }),
      ).toBeVisible()
      await expect(page.getByText(GUIDE_TEXT)).toBeVisible()
      await page.goto(`${connection.url}${path(stay, '/access')}`)
      const digits = await page
        .locator('.ui-door-code__groups')
        .first()
        .innerText()
      expect(digits.replace(/\s+/g, '')).toBe('583920')
      await context.close()
    } finally {
      releaseScript()
      await deleteGuide(db, guide.id)
    }
  })

  test('once the stay is saved, the guide and access pages say so', async () => {
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    await seedGrant({
      stayId: stay.stayId,
      accessPointId: doorPoint,
      pin: '274615',
    })
    const guide = await seedAfterCheckInGuide()
    try {
      const context = await browser.newContext({
        viewport: { width: 390, height: HEIGHT },
      })
      const page = await context.newPage()
      await page.goto(`${server.url}${path(stay)}`)
      // The worker keeps the stay's list once the whole list is saved.
      await expect.poll(() => savedStayCount(page), SAVE_WAIT).toBe(1)
      await page.goto(`${server.url}${path(stay, `/guides/${guide.slug}`)}`)
      await expect(
        page.getByText(/Your whole stay is saved on your phone/),
      ).toBeVisible(SAVE_WAIT)
      await expectAxeClean(page)
      await shotAtEachWidth(page, 'stay-saved-guide')
      await page.goto(`${server.url}${path(stay, '/access')}`)
      await expect(
        page.getByText(/Your whole stay is saved on your phone/),
      ).toBeVisible(SAVE_WAIT)
      await expectAxeClean(page)
      await shotAtEachWidth(page, 'stay-saved-access')
      await context.close()
    } finally {
      await deleteGuide(db, guide.id)
    }
  })

  test('a guide no longer open is dropped at the next home visit, and another stay is never saved', async () => {
    const stay = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    const other = await seedStay({
      arrivalIn: -1,
      departureIn: 2,
      checkedIn: true,
    })
    const guide = await seedAfterCheckInGuide()
    try {
      const context = await browser.newContext({
        viewport: { width: 390, height: HEIGHT },
      })
      const page = await context.newPage()
      await page.goto(`${server.url}${path(stay)}`)
      const guidePath = path(stay, `/guides/${guide.slug}`)
      await expect.poll(() => savedPaths(page), SAVE_WAIT).toContain(guidePath)

      // The home page's own list names only its stay; a list with another stay's pages saves none of them.
      const reply = await requestStaySave(page, [
        path(other),
        path(other, '/access'),
      ])
      expect(reply).toMatchObject({ type: 'save-stay-result', saved: false })
      expect(
        (await savedPaths(page)).filter((saved) => saved.includes(other.token)),
      ).toEqual([])

      await unpublishGuide(db, guide.id)
      await page.reload()
      await expect
        .poll(() => savedPaths(page), SAVE_WAIT)
        .not.toContain(guidePath)
      expect(await savedPaths(page)).toContain(path(stay, '/access'))
      await context.close()
    } finally {
      await deleteGuide(db, guide.id)
    }
  })
})

const SAVE_WAIT = { timeout: 20_000 }

function savedStayCount(page: Page): Promise<number> {
  return page.evaluate(
    async () => (await (await caches.open('stays')).keys()).length,
  )
}

/** Opens the access page through the proxy and waits until it is saved on the phone. */
async function openSaved(
  connection: { readonly url: string },
  stay: SeededStay,
  options: Pick<VisitOptions, 'clockAt' | 'reducedMotion'>,
): Promise<{ readonly page: Page; readonly context: BrowserContext }> {
  const context = await browser.newContext({
    viewport: { width: 390, height: HEIGHT },
    ...(options.reducedMotion ? { reducedMotion: options.reducedMotion } : {}),
  })
  const page = await context.newPage()
  if (options.clockAt) await page.clock.install({ time: options.clockAt })
  await page.goto(`${connection.url}${path(stay, '/access')}`)
  // A page still waiting for its code has no save hint to read, so this looks at the saved copy itself.
  await expect.poll(() => savedCopyHas(page, '<main'), SAVE_WAIT).toBe(true)
  return { page, context }
}

/** Whether the copy of this page saved on the phone contains `text`. */
function savedCopyHas(page: Page, text: string): Promise<boolean> {
  return page.evaluate(async (wanted) => {
    const saved = await caches.match(`${location.origin}${location.pathname}`)
    return saved ? (await saved.text()).includes(wanted) : false
  }, text)
}
