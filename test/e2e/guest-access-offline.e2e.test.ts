// The guest access page in Chromium against the production build with no connection: the saved copy still shows the
// code and the night contact (the browser reaches the server through a proxy the test closes).
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { sql } from 'drizzle-orm'
import type { BrowserContext, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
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
} from './guest-home-access.test-support'
import type { VisitOptions } from './guest-home-access.test-support'

beforeAll(startSuite)
afterAll(endSuite)

// The browser reaches the server through a small proxy the test can close: no connection, as in airplane mode.
async function openConnection(): Promise<{
  readonly url: string
  readonly cut: () => void
}> {
  const proxy = createServer((incoming, outgoing) => {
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
    cut: () => {
      proxy.close()
      proxy.closeAllConnections()
    },
  }
}

describe('without a connection', () => {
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
      .getByRole('button', { name: 'Tell the host and show the backup code' })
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
      .getByRole('button', { name: 'Tell the host and show the backup code' })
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

const SAVE_WAIT = { timeout: 20_000 }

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
