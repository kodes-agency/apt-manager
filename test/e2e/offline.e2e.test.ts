// P0.4 check 10 in desktop browsers: a page visited once reloads with no connection, through the hand-written
// service worker (public/sw.js). The real pass is on the owner's phone; see docs/research/phase-0-results.md.
//
// The browser reaches the server through a small proxy the test controls: `cut` closes it (no connection, as in
// airplane mode), `down` answers 502 (Railway's edge during a redeploy), `hang` never answers (a dead network that
// still looks connected), `gone` answers 410 (a replaced link), `no-store` marks every answer no-store. The page head's
// manifest and favicons are saved with the page: WebKit holds the page's load until its manifest arrives.
// Playwright's own offline switch breaks pages served by a service worker in WebKit.
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chromium, webkit } from 'playwright'
import type { Browser, BrowserType, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'
import { HEAD_FILES } from '#/shared/app-icons'

const { url: serverUrl } = inject('server')
const SAVED = 'Saved on this phone'
const SAVED_COPY = 'this is the saved copy'
const NETWORK_TIMEOUT_MS = 4000 // public/sw.js

type Mode = 'pass' | 'down' | 'hang' | 'gone' | 'no-store'

interface Connection {
  readonly url: string
  readonly set: (mode: Mode) => void
  readonly cut: () => void
}

async function openConnection(): Promise<Connection> {
  let mode: Mode = 'pass'
  const proxy = createServer((incoming, outgoing) => {
    if (mode === 'hang') return
    if (mode === 'down') {
      outgoing.writeHead(502).end()
      return
    }
    if (mode === 'gone') {
      // Full Chromium replaces an empty 410 with its own network error page.
      outgoing
        .writeHead(410, { 'content-type': 'text/html; charset=utf-8' })
        .end('<!doctype html><title>Link expired</title><p>Link expired</p>')
      return
    }
    const upstream = request(
      new URL(incoming.url ?? '/', serverUrl),
      { method: incoming.method, headers: incoming.headers },
      (reply) => {
        const headers =
          mode === 'no-store'
            ? { ...reply.headers, 'cache-control': 'no-store' }
            : reply.headers
        outgoing.writeHead(reply.statusCode ?? 502, headers)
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
    },
    cut: () => {
      proxy.close()
      proxy.closeAllConnections()
    },
  }
}

/** The paths (and query strings) of everything the service worker saved. */
async function savedEntries(page: Page): Promise<Array<string>> {
  return page.evaluate(async () => {
    const keys = await Promise.all(
      (await caches.keys()).map(async (name) =>
        (await (await caches.open(name)).keys()).map((r) => {
          const entry = new URL(r.url)
          return `${entry.pathname}${entry.search}`
        }),
      ),
    )
    return keys.flat()
  })
}

const renderedAt = (page: Page) =>
  page.getByTestId('rendered-at').getAttribute('datetime')

/** When the server made the copy the worker saved (it fetches its own copy when asked to save the page). */
function savedRender(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const saved = await caches.match(`${location.origin}/offline-check`)
    const html = saved ? await saved.text() : ''
    return /datetime="([^"]+)"/i.exec(html)?.[1] ?? null
  })
}

describe.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as ReadonlyArray<[string, BrowserType]>)('%s', (_name, browserType) => {
  let browser: Browser

  beforeAll(async () => {
    browser = await browserType.launch()
  })

  afterAll(async () => {
    await browser.close()
  })

  /** Opens the test page once, online, and waits until it is saved. */
  async function visitOnce(connection: Connection, path = '/offline-check') {
    const page = await (await browser.newContext()).newPage()
    await page.goto(`${connection.url}${path}`)
    await page.getByText(SAVED).waitFor()
    return {
      page,
      firstRender: await renderedAt(page),
      savedCopy: await savedRender(page),
    }
  }

  test('a page visited once reloads with no connection', async () => {
    const connection = await openConnection()
    const { page, savedCopy } = await visitOnce(connection)
    expect(savedCopy).not.toBeNull()

    connection.cut()
    // Both visits must hydrate cleanly, even when WebKit and Node format dates differently.
    expect(await page.pageErrors()).toEqual([])
    await page.reload()

    await page.getByText(SAVED_COPY).waitFor()
    expect(await renderedAt(page)).toBe(savedCopy)
    expect(await page.pageErrors()).toEqual([])
    await page.context().close()
  })

  test('the manifest and favicons are saved with the page, so a saved page never waits on them', async () => {
    const connection = await openConnection()
    const { page } = await visitOnce(connection)
    expect(await savedEntries(page)).toEqual(
      expect.arrayContaining([...HEAD_FILES]),
    )
    connection.cut()
    await page.context().close()
  })

  test('online, a reload always shows a fresh page from the server', async () => {
    const connection = await openConnection()
    const { page, firstRender, savedCopy } = await visitOnce(connection)

    await page.reload()

    await page.getByText(SAVED).waitFor()
    expect(await renderedAt(page)).not.toBe(firstRender)
    expect(await renderedAt(page)).not.toBe(savedCopy)
    connection.cut()
    await page.context().close()
  })

  test('a server error (502 during a redeploy) shows the saved copy', async () => {
    const connection = await openConnection()
    const { page, savedCopy } = await visitOnce(connection)

    connection.set('down')
    await page.reload()

    await page.getByText(SAVED_COPY).waitFor()
    expect(await renderedAt(page)).toBe(savedCopy)
    connection.cut()
    await page.context().close()
  })

  test('a server that never answers shows the saved copy after a few seconds', async () => {
    const connection = await openConnection()
    const { page, savedCopy } = await visitOnce(connection)

    connection.set('hang')
    const reloadedAt = Date.now()
    await page.reload()

    expect(await renderedAt(page)).toBe(savedCopy)
    expect(Date.now() - reloadedAt).toBeLessThan(NETWORK_TIMEOUT_MS + 3000)
    connection.cut()
    await page.context().close()
  })

  test('one saved copy per page, whatever the query string', async () => {
    const connection = await openConnection()
    const { page, savedCopy } = await visitOnce(
      connection,
      '/offline-check?from=chat',
    )
    expect(await savedEntries(page)).toContain('/offline-check')
    expect(
      (await savedEntries(page)).filter((entry) => entry.includes('?')),
    ).toEqual([])

    connection.cut()
    await page.goto(`${connection.url}/offline-check?other=1`)

    expect(await renderedAt(page)).toBe(savedCopy)
    await page.context().close()
  })

  /** Asks the worker to save this page again, as the page does itself (src/pwa/save-for-offline.ts). */
  function askToSave(
    page: Page,
    fresh: boolean,
    assets: string[] = [],
  ): Promise<unknown> {
    return page.evaluate(
      async (options) => {
        const { active } = await navigator.serviceWorker.ready
        return new Promise<unknown>((resolve) => {
          navigator.serviceWorker.addEventListener('message', (event) =>
            resolve(event.data),
          )
          active?.postMessage({
            type: 'save-page',
            id: 'again',
            ...options,
          })
        })
      },
      { fresh, assets },
    )
  }

  test('a missing route script prevents a save confirmation, a missing font can fall back', async () => {
    const connection = await openConnection()
    const { page } = await visitOnce(connection)
    try {
      connection.set('down')
      expect(
        await askToSave(page, false, ['/assets/unavailable.js']),
      ).toMatchObject({ saved: false })
      expect(
        await askToSave(page, false, ['/assets/unavailable.woff2']),
      ).toMatchObject({ saved: true })
    } finally {
      connection.cut()
      await page.context().close()
    }
  })

  test('a save marked fresh replaces a copy saved a moment ago; a plain one keeps it', async () => {
    const connection = await openConnection()
    const { page, savedCopy } = await visitOnce(connection)

    expect(await askToSave(page, false)).toMatchObject({ saved: true })
    expect(await savedRender(page)).toBe(savedCopy)

    expect(await askToSave(page, true)).toMatchObject({ saved: true })
    const freshCopy = await savedRender(page)
    expect(freshCopy).not.toBeNull()
    expect(freshCopy).not.toBe(savedCopy)

    connection.cut()
    await page.reload()
    await page.getByText(SAVED_COPY).waitFor()
    expect(await renderedAt(page)).toBe(freshCopy)
    await page.context().close()
  })

  test('a page the server says is gone (a replaced link) is no longer kept', async () => {
    const connection = await openConnection()
    const { page } = await visitOnce(connection)
    expect(await savedEntries(page)).toContain('/offline-check')

    connection.set('gone')
    expect((await page.reload())?.status()).toBe(410)
    await expect.poll(() => savedEntries(page)).not.toContain('/offline-check')
    connection.cut()

    await expect(page.reload()).rejects.toThrow()
    await page.context().close()
  })

  test('a page the server marks no-store is not saved', async () => {
    const connection = await openConnection()
    connection.set('no-store')
    const page = await (await browser.newContext()).newPage()
    await page.goto(`${connection.url}/offline-check`)

    await page.getByText('Could not save this page').waitFor()
    expect(await savedEntries(page)).not.toContain('/offline-check')
    connection.cut()
    await page.context().close()
  })

  test('a save request sent from an admin page is refused', async () => {
    const connection = await openConnection()
    const { page } = await visitOnce(connection)
    await page.goto(`${connection.url}/admin/login`)

    const reply = await page.evaluate(async () => {
      const { active } = await navigator.serviceWorker.ready
      return new Promise<unknown>((resolve) => {
        navigator.serviceWorker.addEventListener('message', (event) =>
          resolve(event.data),
        )
        active?.postMessage({ type: 'save-page', id: 'from-admin', assets: [] })
      })
    })

    expect(reply).toEqual({
      type: 'save-page-result',
      id: 'from-admin',
      saved: false,
      stay: false,
    })
    expect(
      (await savedEntries(page)).filter((entry) => entry.startsWith('/admin')),
    ).toEqual([])
    connection.cut()
    await page.context().close()
  })

  test('admin pages are never saved on the phone', async () => {
    const connection = await openConnection()
    const { page } = await visitOnce(connection)
    await page.goto(`${connection.url}/admin/login`)
    await page.getByRole('heading', { name: 'Sign in' }).waitFor()

    // Built files may be saved (/assets/admin_.login-….js is code, not data); admin pages may not.
    const entries = await savedEntries(page)
    expect(entries).toContain('/offline-check')
    expect(entries.filter((entry) => entry.startsWith('/admin'))).toEqual([])

    connection.cut()
    await expect(page.reload()).rejects.toThrow()
    await page.context().close()
  })
})
