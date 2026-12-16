// An isolated database, real owner service worker, and a stand-in for the OS subscription prompt.
// No test enrols the browser with a push service or contacts a provider.
import type { Page } from 'playwright'
import { sql } from 'drizzle-orm'
import { newId } from '#/shared/ids'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import {
  fakeOwnerPush,
  pushSubscription,
} from '#/integrations/fakes/owner-push'
import { activeOwnerId } from '#/platform/db/owner'
import { changePushDevice, preparePush } from '#/flows/owner-push'
import { DEVICE_LIMIT } from '#/modules/owner-push/index.server'
import { BOOKING_ID_START } from '../support/e2e-booking-ids'
import { insertStay } from '../support/insert-stay'
import { serverFnId } from '../support/app-server'
import { hydrated, settled } from '../support/page-helpers'
import {
  endSuite,
  db,
  cipher,
  expectClean,
  raise,
  resetOps,
  seedReportableStay,
  server,
  startSuite,
  visit,
} from './admin-ops.test-support'

beforeAll(() => startSuite(BOOKING_ID_START.adminPhone, '198.51.100.70'))
beforeEach(resetOps)
afterAll(endSuite)

async function simulatePhone(
  page: Page,
  standalone: boolean,
  deny = false,
  mode?: 'subscribe' | 'unsubscribe' | 'unsupported',
  initial: 'off' | 'waiting' = 'off',
) {
  await page.addInitScript(
    ({ standalone: installed, deny: blocked, data, stall: held }) => {
      const delayed = () =>
        new Promise<void>((resolve) =>
          window.addEventListener('os-finished', () => resolve(), {
            once: true,
          }),
        )
      Object.defineProperty(navigator, 'userAgent', {
        value: 'iPhone Mobile Safari',
      })
      Object.defineProperty(navigator, 'standalone', { value: installed })
      // Tabs in this isolated browser context share the simulated OS grant and
      // an integer for the current synthetic subscription. No keys are stored.
      const permission = () =>
        localStorage.getItem('mock-permission') ?? 'default'
      const issued = () => Number(localStorage.getItem('mock-issued') ?? 0)
      Object.defineProperty(navigator, 'setAppBadge', {
        value: async (count: number) => {
          document.documentElement.dataset.badge = String(count)
        },
      })
      Object.defineProperty(navigator, 'clearAppBadge', {
        value: async () => {
          document.documentElement.dataset.badge = '0'
        },
      })
      const subscription = (n: number) => {
        const endpoint =
          n === 1 ? data.endpoint : data.endpoint + '-' + String(n)
        return {
          endpoint,
          toJSON: () => ({ ...data, endpoint }),
          unsubscribe: async () => {
            if (held === 'unsubscribe') await delayed()
            if (Number(localStorage.getItem('mock-active')) === n)
              localStorage.removeItem('mock-active')
            document.documentElement.dataset.renew = 'yes'
            return true
          },
        }
      }
      Object.defineProperty(window, 'Notification', {
        value: {
          get permission() {
            return permission()
          },
          async requestPermission() {
            document.documentElement.dataset.prompt = 'yes'
            localStorage.setItem(
              'mock-permission',
              blocked ? 'denied' : 'granted',
            )
            return permission()
          },
        },
      })
      Object.defineProperty(PushManager.prototype, 'getSubscription', {
        value: async () => {
          if (permission() !== 'granted')
            throw Error('Read subscription before permission')
          const active = Number(localStorage.getItem('mock-active'))
          return active ? subscription(active) : null
        },
      })
      Object.defineProperty(PushManager.prototype, 'subscribe', {
        value: async (options: PushSubscriptionOptionsInit) => {
          if (
            permission() !== 'granted' ||
            !options.userVisibleOnly ||
            !options.applicationServerKey
          )
            throw Error('Expected opt-in Web Push')
          if (held === 'subscribe') await delayed()
          const number = issued() + 1
          localStorage.setItem('mock-active', String(number))
          localStorage.setItem('mock-issued', String(number))
          document.documentElement.dataset.issued = String(number)
          return subscription(number)
        },
      })
    },
    {
      standalone,
      deny,
      stall: mode,
      data: pushSubscription(
        mode === 'unsupported'
          ? 'https://unsupported.example.test/push'
          : 'https://web.push.apple.com/synthetic' + (mode ? '-' + mode : ''),
      ),
    },
  )
  await page.goto(server.url + '/admin/notifications')
  await hydrated(page)
  if (initial === 'off')
    await page.getByText('Off on this device', { exact: true }).waitFor()
  else await page.getByText('Checking this device…', { exact: true }).waitFor()
}

test('the admin has a separate install identity and a private network-only fallback', async () => {
  const v = await visit('/admin', 390)
  const { page, context } = v
  expect(await page.locator('link[rel="manifest"]').getAttribute('href')).toBe(
    '/owner.webmanifest',
  )
  expect(
    await page.locator('link[rel="apple-touch-icon"]').getAttribute('href'),
  ).toBe('/icons/owner-180.png')
  const manifest = await context.request.get(server.url + '/owner.webmanifest')
  expect(await manifest.json()).toMatchObject({
    id: '/admin',
    start_url: '/admin',
    scope: '/admin',
    display: 'standalone',
    short_name: 'Expo Host',
  })
  await page.waitForFunction(() =>
    navigator.serviceWorker.controller?.scriptURL.endsWith('/owner-sw.js'),
  )
  expect(
    await page.evaluate(
      async () => new URL((await navigator.serviceWorker.ready).scope).pathname,
    ),
  ).toBe('/admin')
  await context.setOffline(true)
  await page.getByText('You’re offline').waitFor()
  const response = await page.goto(server.url + '/admin/alerts')
  expect(response?.status()).toBe(503)
  expect(response?.headers()['cache-control']).toBe('no-store')
  expect(await page.locator('body').innerText()).toContain('You’re offline')
  expect(await page.evaluate(() => caches.keys())).toEqual([])
  await context.setOffline(false)
  await page.getByRole('link', { name: 'Try again' }).click()
  await page.getByRole('heading', { name: 'Alerts', exact: true }).waitFor()
  await context.close()
})

test.each([320, 390, 1440])(
  'notification controls are accessible at %i px',
  async (width) => {
    const v = await visit('/admin', width)
    if (width < 1024) await v.page.getByRole('button', { name: 'More' }).click()
    await v.page
      .getByRole('navigation', { name: 'Admin' })
      .getByRole('link', { name: 'Notifications' })
      .click()
    await v.page.getByText('Off on this device', { exact: true }).waitFor()
    await settled(v.page)
    await expectClean(v, 'admin-phone-' + width)
    await v.context.close()
  },
)

test('Safari gives installation instructions without a permission prompt', async () => {
  const v = await visit('/admin', 390)
  await simulatePhone(v.page, false)
  await v.page.getByRole('heading', { name: 'Add to your iPhone' }).waitFor()
  expect(
    await v.page.getByRole('button', { name: 'Turn on notifications' }).count(),
  ).toBe(0)
  expect(await v.page.locator('html').getAttribute('data-prompt')).toBeNull()
  await expectClean(v, 'admin-phone-safari')
  await v.context.close()
})

test('an installed iPhone can opt in, change the filter and stop alerts for this device', async () => {
  const v = await visit('/admin', 390)
  const { page } = v
  await simulatePhone(page, true)
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true })
  expect(await page.locator('html').getAttribute('data-prompt')).toBeNull()
  expect(
    await page
      .getByRole('radio', { name: /Alerts and guest activity/ })
      .isChecked(),
  ).toBe(true)
  await button('Turn on notifications').click()
  await button('Send test to this device').waitFor()
  expect(await page.locator('html').getAttribute('data-prompt')).toBe('yes')
  const urgent = page.getByRole('radio', { name: /Urgent only/ })
  await urgent.check()
  await button('Send test to this device').click()
  await page
    .getByText('The push service accepted the test.', { exact: false })
    .waitFor()
  expect(await urgent.isChecked()).toBe(true)
  await button('Save preference').click()
  await page.getByText('Notification preference saved.').waitFor()
  await settled(page)
  await expectClean(v, 'admin-phone-installed')
  await button('Turn off on this device').click()
  await button('Turn on notifications').waitFor()
  await page.getByText('Off on this device', { exact: true }).waitFor()
  await v.context.close()
})

test('an unsupported provider is never submitted and does not strand management of other devices', async () => {
  const existing = await visit('/admin', 390)
  await simulatePhone(existing.page, true)
  await existing.page
    .getByRole('button', { name: 'Turn on notifications' })
    .click()
  await existing.page.getByText('On for this device', { exact: true }).waitFor()
  await existing.context.close()
  const v = await visit('/admin', 390)
  const { page } = v
  const saveId = await serverFnId('savePushDevice')
  const attempted: string[] = []
  page.on('request', (req) => {
    if (
      req.url().includes(saveId) ||
      req.postData()?.includes('unsupported.example.test')
    )
      attempted.push(req.method())
  })
  await simulatePhone(page, true, false, 'unsupported')
  const enable = page.getByRole('button', { name: 'Turn on notifications' })
  await enable.click()
  await page
    .getByText('This notification service isn’t supported.', { exact: false })
    .waitFor()
  expect(
    await page.evaluate(() => localStorage.getItem('mock-active')),
  ).toBeNull()
  expect(await page.locator('html').getAttribute('data-renew')).toBe('yes')
  // An unsupported, already-existing subscription must never cause another attempt.
  await page.evaluate(() => localStorage.setItem('mock-active', '1'))
  await page.reload()
  await hydrated(page)
  await page.getByText(/Unsupported notification service/).waitFor()
  expect(await enable.count()).toBe(0)
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByText('Device removed.').waitFor()
  expect(attempted).toEqual([])
  expect(await page.evaluate(() => localStorage.getItem('mock-active'))).toBe(
    '1',
  )
  await v.context.close()
})

test('a full device list preserves Guest reports only through removal and pairing retry', async () => {
  const owner = await activeOwnerId(db)
  if (!owner) throw Error('missing test owner')
  const services = {
    db,
    cipher,
    now: () => new Date(),
    adminOrigin: server.origin,
    ownerPush: fakeOwnerPush(),
  }
  const ready = await preparePush(owner, null, services)
  if (!ready.ok) throw Error('setup failed')
  for (let n = 0; n < DEVICE_LIMIT; n++) {
    expect(
      await changePushDevice(
        owner,
        {
          intent: 'pair',
          subscription: pushSubscription(
            `https://web.push.apple.com/synthetic-old-${n}`,
          ),
          platform: 'Mac',
          applicationKey: ready.publicKey,
          preference: 'all',
        },
        services,
      ),
    ).toMatchObject({ ok: true })
  }
  const v = await visit('/admin', 390)
  const { page } = v
  await simulatePhone(page, true)
  const reports = page.getByRole('radio', { name: 'Guest reports only' })
  const turnOn = page.getByRole('button', { name: 'Turn on notifications' })
  await reports.check()
  await turnOn.click()
  await page.getByText('Remove an old device before adding another.').waitFor()
  expect(await reports.isChecked()).toBe(true)
  await page
    .getByRole('button', { name: 'Remove', exact: true })
    .first()
    .click()
  await page.getByText('Device removed.').waitFor()
  expect(await reports.isChecked()).toBe(true)
  await turnOn.click()
  await page.getByText('On for this device', { exact: true }).waitFor()
  await page.reload()
  await hydrated(page)
  await page.getByText('On for this device', { exact: true }).waitFor()
  expect(await reports.isChecked()).toBe(true)
  expect(
    await page.getByRole('button', { name: 'Remove', exact: true }).count(),
  ).toBe(DEVICE_LIMIT - 1)
  await v.context.close()
})

test.each(['hang', 'reject'])(
  'a local subscription %s cannot block removing another phone and a stale edit cannot re-pair it',
  async (mode) => {
    const v = await visit('/admin', 390)
    const { page } = v
    await simulatePhone(page, true)
    const turnOn = page.getByRole('button', { name: 'Turn on notifications' })
    await turnOn.click()
    const send = page.getByRole('button', { name: 'Send test to this device' })
    await send.waitFor()
    await page.getByRole('radio', { name: 'Urgent only' }).check()
    const other = await visit('/admin', 390)
    await other.page.addInitScript((failure) => {
      Object.defineProperty(window, 'Notification', {
        value: { permission: 'granted' },
      })
      Object.defineProperty(PushManager.prototype, 'getSubscription', {
        value: async () => {
          if (failure === 'reject') throw Error('local provider unavailable')
          return new Promise(() => {})
        },
      })
    }, mode)
    await other.page.goto(server.url + '/admin/notifications')
    await hydrated(other.page)
    await other.page
      .getByText('This browser didn’t respond')
      .waitFor({ timeout: 8400 })
    await other.page
      .getByRole('button', { name: 'Remove', exact: true })
      .click()
    await other.page.getByText('Device removed.').waitFor()
    await other.context.close()
    await page.getByRole('button', { name: 'Save preference' }).click()
    await page.getByText('This device changed.', { exact: false }).waitFor()
    await turnOn.waitFor()
    expect(await send.count()).toBe(0)
    expect(await page.locator('html').getAttribute('data-issued')).toBe('1')
    // Only an explicit pairing action may replace the stale browser subscription.
    await turnOn.click()
    await send.waitFor()
    expect(await page.locator('html').getAttribute('data-renew')).toBe('yes')
    expect(await page.locator('html').getAttribute('data-issued')).toBe('2')
    await v.context.close()
  },
)

test.each(['subscribe', 'unsubscribe'] as const)(
  'a stalled %s releases device controls and a late reply cannot pair the phone',
  async (stall) => {
    const other = await visit('/admin', 390)
    await simulatePhone(other.page, true)
    await other.page
      .getByRole('button', { name: 'Turn on notifications' })
      .click()
    await other.page.getByText('On for this device', { exact: true }).waitFor()
    await other.context.close()
    const v = await visit('/admin', 390)
    const { page } = v
    await simulatePhone(page, true, false, stall)
    await page.getByRole('button', { name: 'Turn on notifications' }).click()
    if (stall === 'unsubscribe') {
      await page
        .getByRole('button', { name: 'Turn off on this device' })
        .click()
    }
    await page
      .getByText(
        stall === 'subscribe'
          ? 'Pairing stopped.'
          : 'Delivery stopped on the server.',
        { exact: false },
      )
      .waitFor({ timeout: 12500 })
    const remove = page.getByRole('button', { name: 'Remove', exact: true })
    await remove.click()
    await page.getByText('Device removed.', { exact: true }).waitFor()
    await page.evaluate(() => window.dispatchEvent(new Event('os-finished')))
    await page.waitForFunction(
      (mode) =>
        mode === 'subscribe'
          ? localStorage.getItem('mock-active') === '1'
          : localStorage.getItem('mock-active') === null,
      stall,
    )
    await page.reload()
    await page.getByText('Off on this device', { exact: true }).waitFor()
    expect(await remove.count()).toBe(0)
    const rows = await db.execute(
      sql`select id from audit_log where action='owner_push_changed' and details->>'change'='enabled'`,
    )
    expect(rows.rows).toHaveLength(stall === 'subscribe' ? 1 : 2)
    await v.context.close()
  },
)

test('an installed iPhone without URL.canParse enrolls and can manage its subscription after reload', async () => {
  const v = await visit('/admin', 390)
  const { page } = v
  await page.addInitScript(() =>
    Object.defineProperty(URL, 'canParse', { value: undefined }),
  )
  await simulatePhone(page, true)
  expect(await page.evaluate(() => typeof URL.canParse)).toBe('undefined')
  await page.getByRole('button', { name: 'Turn on notifications' }).click()
  await page.getByText('On for this device', { exact: true }).waitFor()
  await page.reload()
  await hydrated(page)
  await page.getByText('On for this device', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Turn off on this device' }).click()
  await page.getByText('Off on this device', { exact: true }).waitFor()
  await v.context.close()
})

test('two enrollment gestures already awaiting permission share one native subscription and one write', async () => {
  const v = await visit('/admin', 390)
  const { page, context } = v
  const other = await context.newPage()
  const fn = await serverFnId('savePushDevice')
  let writes = 0
  context.on('request', (req) => {
    if (req.url().includes(fn) && req.method() === 'POST') writes++
  })
  try {
    for (const tab of [page, other]) {
      await simulatePhone(tab, true)
      await tab.evaluate(() => {
        const request = Notification.requestPermission.bind(Notification)
        Notification.requestPermission = async () => {
          document.documentElement.dataset.permission = 'waiting'
          await new Promise<void>((resolve) =>
            window.addEventListener('grant', () => resolve(), { once: true }),
          )
          return request()
        }
      })
      await tab.getByRole('button', { name: 'Turn on notifications' }).click()
      await tab.locator('html[data-permission="waiting"]').waitFor()
    }
    await Promise.all(
      [page, other].map((tab) =>
        tab.evaluate(() => window.dispatchEvent(new Event('grant'))),
      ),
    )
    for (const tab of [page, other])
      await tab.getByText('On for this device', { exact: true }).waitFor()
    expect(writes).toBe(1)
    expect(await page.evaluate(() => localStorage.getItem('mock-issued'))).toBe(
      '1',
    )
  } finally {
    await context.close()
  }
})
test.each(['with broadcast', 'without broadcast'])(
  'an enrollment finishing after navigation refreshes the new page and another open tab (%s)',
  async (mode) => {
    const v = await visit('/admin', 390)
    const { page, context } = v
    if (mode === 'without broadcast') {
      await context.addInitScript(() =>
        Object.defineProperty(window, 'BroadcastChannel', { value: undefined }),
      )
    }
    await simulatePhone(page, true)
    const fn = await serverFnId('savePushDevice')
    let writes = 0
    context.on('request', (req) => {
      if (req.url().includes(fn) && req.method() === 'POST') writes++
    })
    // Hold the real fetch before transmission, including in browsers that
    // route service worker requests outside Playwright's network interception.
    await page.evaluate((id) => {
      const original = window.fetch
      window.fetch = async (...args) => {
        const target = args[0]
        const url = target instanceof Request ? target.url : String(target)
        if (url.includes('/_serverFn/' + id)) {
          document.documentElement.dataset.pairing = 'waiting'
          await new Promise<void>((resolve) =>
            window.addEventListener('release-pairing', () => resolve(), {
              once: true,
            }),
          )
        }
        return original(...args)
      }
    }, fn)
    try {
      await page.getByRole('button', { name: 'Turn on notifications' }).click()
      await page
        .locator('html[data-pairing="waiting"]')
        .waitFor({ timeout: 5000 })
      const nav = page.getByRole('navigation', { name: 'Admin' })
      await nav.getByRole('link', { name: 'Stays', exact: true }).click()
      await page.getByRole('heading', { name: 'Stays', exact: true }).waitFor()
      await page.getByRole('button', { name: 'More' }).click()
      await nav.getByRole('link', { name: 'Notifications' }).click()
      await page.getByText('Checking this device…', { exact: true }).waitFor()
      // Even if broadcasts are unavailable, a new tab waits for the in-flight
      // enrollment before reading the native subscription or announcing "Off".
      const other = await context.newPage()
      await simulatePhone(other, true, false, undefined, 'waiting')
      await other.bringToFront()
      if (mode === 'without broadcast')
        expect(await other.evaluate(() => typeof BroadcastChannel)).toBe(
          'undefined',
        )
      await other.waitForFunction(
        async () => {
          const { pending } = await navigator.locks.query()
          return pending?.some(
            (lock) =>
              lock.name === 'expo-host-enrollment' && lock.mode === 'shared',
          )
        },
        undefined,
        { timeout: 5000 },
      )
      for (const tab of [page, other]) {
        expect(
          await tab.getByText('Off on this device', { exact: true }).count(),
        ).toBe(0)
        expect(
          await tab
            .getByRole('button', { name: 'Turn on notifications' })
            .count(),
        ).toBe(0)
      }
      await page.evaluate(() =>
        window.dispatchEvent(new Event('release-pairing')),
      )
      await other.getByText('On for this device', { exact: true }).waitFor()
      await page.getByText('On for this device', { exact: true }).waitFor()
      expect(writes).toBe(1)
      expect(
        await page.evaluate(() => localStorage.getItem('mock-issued')),
      ).toBe('1')
      expect(
        await other
          .getByRole('button', { name: 'Remove', exact: true })
          .count(),
      ).toBe(0)
      await page
        .getByRole('button', { name: 'Turn off on this device' })
        .waitFor()
      await other
        .getByRole('button', { name: 'Turn off on this device' })
        .click()
      await page.getByText('Off on this device', { exact: true }).waitFor()
    } finally {
      await context.close()
    }
  },
)

test('returning to Notifications checks shared permission and ignores an older tab response', async () => {
  const v = await visit('/admin', 390)
  const { page, context } = v
  await simulatePhone(page, true)
  const other = await context.newPage()
  await simulatePhone(other, true)
  await page.bringToFront()
  const fn = await serverFnId('getPushSetup')
  await page.evaluate((id) => {
    const original = window.fetch
    let hold = true
    window.fetch = async (...args) => {
      const response = await original(...args)
      if (hold && response.url.includes('/_serverFn/' + id)) {
        hold = false
        document.documentElement.dataset.pending = 'yes'
        await new Promise<void>((resolve) =>
          window.addEventListener('release-read', () => resolve(), {
            once: true,
          }),
        )
      }
      return response
    }
    window.dispatchEvent(new Event('online'))
  }, fn)
  await page.locator('html[data-pending="yes"]').waitFor()
  await other.bringToFront()
  await other.getByRole('button', { name: 'Turn on notifications' }).click()
  await other.getByText('On for this device', { exact: true }).waitFor()

  await page.bringToFront()
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  )
  const on = page.getByText('On for this device', { exact: true })
  await on.waitFor()
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('release-read'))
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    )
  })
  expect(await on.isVisible()).toBe(true)
  expect(
    await page.getByRole('button', { name: 'Turn on notifications' }).count(),
  ).toBe(0)
  const urgent = page.getByRole('radio', { name: 'Urgent only' })
  await urgent.check()
  const check = page.waitForResponse((response) => response.url().includes(fn))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await check
  await on.waitFor()
  expect(await urgent.isChecked()).toBe(true)

  await other.bringToFront()
  await other.getByRole('button', { name: 'Turn off on this device' }).click()
  await other.getByText('Off on this device', { exact: true }).waitFor()
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.getByText('Off on this device', { exact: true }).waitFor()
  expect(
    await page
      .getByRole('button', { name: 'Send test to this device' })
      .count(),
  ).toBe(0)
  await context.close()
})

test('a pairing timeout and reload cannot announce Off ahead of the blocked write', async () => {
  const v = await visit('/admin', 390)
  const { page } = v
  await simulatePhone(page, true)
  const waiting = async () =>
    Number(
      (
        await db.execute(sql`
    select count(*) as n from pg_stat_activity
    where datname = current_database() and wait_event_type = 'Lock'
      and query like '%integration_state%'
  `)
      ).rows[0].n,
    )
  try {
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select 1 from integration_state where key='owner_push.registry' for update`,
      )
      await page.getByRole('button', { name: 'Turn on notifications' }).click()
      await expect.poll(waiting, { timeout: 3500 }).toBeGreaterThanOrEqual(1)
      // Let the actual client timeout fire while the server can still commit.
      await page
        .getByText('Device status unknown.', { exact: false })
        .waitFor({ timeout: 20500 })
      await page.getByRole('button', { name: 'Reload', exact: true }).click()
      await expect.poll(waiting, { timeout: 4500 }).toBeGreaterThanOrEqual(2)
      expect(
        await page.getByText('Off on this device', { exact: true }).count(),
      ).toBe(0)
    })
    await page
      .getByText('On for this device', { exact: true })
      .waitFor({ timeout: 5500 })
    await page
      .getByRole('button', { name: 'Turn off on this device' })
      .waitFor()
  } finally {
    await v.context.close()
  }
}, 40000)

test.each(['savePushDevice', 'getPushSetup'])(
  'a lost %s response hides stale status even after successful enrollment',
  async (name) => {
    const v = await visit('/admin', 390)
    const { page } = v
    await simulatePhone(page, true)
    const id = await serverFnId(name)
    // Keep the browser's real cookie and origin handling, losing only the reply
    // after the server has committed the change.
    await page.evaluate((fn) => {
      const original = window.fetch
      window.fetch = async (...args) => {
        const response = await original(...args)
        if (response.url.includes('/_serverFn/' + fn)) {
          document.documentElement.dataset.lostResponse = String(
            response.status,
          )
          throw new TypeError('Simulated lost response')
        }
        return response
      }
    }, id)
    await page.getByRole('button', { name: 'Turn on notifications' }).click()
    await page.getByText('Device status unknown.', { exact: false }).waitFor()
    expect(await page.locator('html').getAttribute('data-lost-response')).toBe(
      '200',
    )
    expect(
      await page.getByText('Off on this device', { exact: true }).count(),
    ).toBe(0)
    expect(
      await page
        .getByRole('button', {
          name: /Turn on notifications|Turn off on this device/,
        })
        .count(),
    ).toBe(0)
    await page.getByRole('button', { name: 'Reload', exact: true }).waitFor()
    const desktop = await visit('/admin/notifications', 1440)
    await desktop.page.getByText('iPhone · Alerts and guest activity').waitFor()
    await desktop.context.close()
    await v.context.close()
  },
)

test('a stale device list never confirms removal of a new pairing', async () => {
  const v = await visit('/admin', 390)
  const { page } = v
  await simulatePhone(page, true)
  const turnOn = page.getByRole('button', { name: 'Turn on notifications' })
  const turnOff = page.getByRole('button', { name: 'Turn off on this device' })
  await turnOn.click()
  await turnOff.waitFor()
  const desktop = await visit('/admin/notifications', 1440)
  const remove = desktop.page.getByRole('button', {
    name: 'Remove',
    exact: true,
  })
  await remove.waitFor()
  await turnOff.click()
  await turnOn.click()
  await turnOff.waitFor()
  await remove.click()
  await desktop.page
    .getByText('Removal wasn’t confirmed.', { exact: false })
    .waitFor()
  expect(
    await desktop.page.getByText('Device removed.', { exact: true }).count(),
  ).toBe(0)
  // Recheck the now-current slot and remove that pairing deliberately.
  await desktop.page.getByText('iPhone · Alerts and guest activity').waitFor()
  await remove.click()
  await desktop.page.getByText('Device removed.').waitFor()
  await remove.waitFor({ state: 'detached' })
  await desktop.context.close()
  await v.context.close()
})

test('resuming Notifications uses the current inbox count instead of the count at mount', async () => {
  const v = await visit('/admin', 390)
  const { page } = v
  await simulatePhone(page, true)
  await page.getByRole('button', { name: 'Turn on notifications' }).click()
  await page.locator('html[data-badge="0"]').waitFor()
  const alert = await raise({ kind: 'times_not_set' }, new Date())
  const refresh = async (count: string) => {
    await page.evaluate(() => {
      document.documentElement.dataset.badge = 'checking'
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.waitForFunction(
      (n) => document.documentElement.dataset.badge === n,
      count,
      { timeout: 5600 },
    )
  }
  await refresh('1')
  await db.execute(sql`update alert set resolved_at=now() where id=${alert.id}`)
  await refresh('0')
  await v.context.close()
})
test('resuming or reconnecting during edits updates the badge without losing the draft', async () => {
  const alert = await raise({ kind: 'times_not_set' }, new Date())
  const v = await visit('/admin', 390)
  const { page } = v
  await simulatePhone(page, true)
  await page.getByRole('button', { name: 'Turn on notifications' }).click()
  await page.locator('html[data-badge="1"]').waitFor()
  await page.goto(server.url + '/admin/settings#guest-wifi')
  await hydrated(page)
  await page.locator('html[data-badge="1"]').waitFor()
  const network = page
    .getByRole('form', { name: 'Guest Wi-Fi for A10' })
    .getByLabel('Network name')
  const draft = 'My unsaved network'
  await network.fill(draft)
  await db.execute(sql`update alert set resolved_at=now() where id=${alert.id}`)
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  )
  await page.locator('html[data-badge="0"]').waitFor({ timeout: 5600 })
  expect(await network.inputValue()).toBe(draft)
  await raise({ kind: 'times_not_set' }, new Date())
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.locator('html[data-badge="1"]').waitFor({ timeout: 5600 })
  expect(await network.inputValue()).toBe(draft)
  await v.context.close()
})
test('a remote removal clears the local badge while alerts remain open', async () => {
  await raise({ kind: 'times_not_set' }, new Date())
  const v = await visit('/admin', 390)
  const { page } = v
  await simulatePhone(page, true)
  await page.getByRole('button', { name: 'Turn on notifications' }).click()
  await page.getByText('On for this device', { exact: true }).waitFor()
  await page.locator('html[data-badge="1"]').waitFor()
  const desktop = await visit('/admin/notifications', 1440)
  await desktop.page
    .getByRole('button', { name: 'Remove', exact: true })
    .click()
  await desktop.page.getByText('Device removed.', { exact: true }).waitFor()
  await desktop.context.close()
  await page.getByRole('link', { name: 'Stays', exact: true }).click()
  await page.getByRole('heading', { name: 'Stays', exact: true }).waitFor()
  await page.locator('html[data-badge="0"]').waitFor()
  expect(await page.evaluate(() => localStorage.getItem('mock-active'))).toBe(
    '1',
  )
  expect(
    (await db.execute(sql`select id from alert where resolved_at is null`))
      .rows,
  ).toHaveLength(1)
  await v.context.close()
})
test('returning to the same alert count clears a stale worker badge', async () => {
  const v = await visit('/admin', 390)
  const { page } = v
  await simulatePhone(page, true)
  await page.getByRole('button', { name: 'Turn on notifications' }).click()
  await page.getByRole('button', { name: 'Send test to this device' }).waitFor()
  await page.getByRole('link', { name: 'Stays', exact: true }).click()
  await page.getByRole('heading', { name: 'Stays', exact: true }).waitFor()
  await settled(page)
  await page.evaluate(() => {
    document.documentElement.dataset.badge = '1'
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(
    () => document.documentElement.dataset.badge === '0',
    undefined,
    { timeout: 5600 },
  )
  await v.context.close()
})

test('tapping an ЕСТИ notification in an existing window offers a deliberate refresh', async () => {
  const v = await visit('/admin/esti', 390)
  const { page } = v
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  )
  const checkSession = () =>
    page.evaluate(async () => {
      const channel = new MessageChannel()
      const answer = new Promise<unknown>((resolve) => {
        channel.port1.onmessage = (event) => resolve(event.data)
      })
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', {
          origin: location.origin,
          data: { type: 'owner-inbox-ready', path: '/admin/esti' },
          ports: [channel.port2],
        }),
      )
      const result = await answer
      channel.port1.close()
      channel.port2.close()
      return result
    })
  expect(await checkSession()).toBe('authorized')
  const refresh = page.getByRole('button', { name: 'Refresh ЕСТИ' })
  expect(await refresh.count()).toBe(0)
  await page.evaluate(() =>
    navigator.serviceWorker.dispatchEvent(
      new MessageEvent('message', {
        origin: location.origin,
        data: { type: 'owner-inbox', path: '/admin/esti' },
      }),
    ),
  )
  await refresh.click()
  await refresh.waitFor({ state: 'detached' })
  expect(new URL(page.url()).pathname).toBe('/admin/esti')
  // An old, still-hydrated ЕСТИ tab cannot acknowledge readiness after sign-out.
  await v.context.clearCookies()
  expect(await checkSession()).toBe('navigate')
  await page.goto(server.url + '/admin/esti')
  await page.waitForURL('**/admin/login**')
  await v.context.close()
})

test('refusing permission leaves the device off and explains how to recover', async () => {
  const v = await visit('/admin', 320)
  await simulatePhone(v.page, true, true)
  await v.page.getByRole('button', { name: 'Turn on notifications' }).click()
  await v.page.getByText('Permission is off').waitFor()
  expect(
    await v.page
      .getByRole('button', { name: 'Send test to this device' })
      .count(),
  ).toBe(0)
  await expectClean(v, 'admin-phone-blocked')
  await v.context.close()
})

test.each([320, 390, 1440])(
  'guest activity distinguishes a link open from a completed check-in at %i px',
  async (width) => {
    const stay = await seedReportableStay()
    await db.execute(sql`insert into guest_link(id,stay_id,token_hash,expires_at,first_opened_at)
    values (${newId()},${stay},${'d'.repeat(64)},now()+interval '1 day',now()-interval '10 minutes')`)
    await db.execute(sql`update check_in set status='completed', completed_by='guest',
    completed_at=now()-interval '2 minutes' where stay_id=${stay}`)
    await db.execute(sql`insert into audit_log(id,actor,action,subject_type,subject_id,details)
      select ${newId()},'guest','check_in_completed','stay',stay_id,jsonb_build_object('guestCount',1,'checkInId',id)
      from check_in where stay_id=${stay}`)
    const v = await visit('/admin', width)
    const { page } = v
    await page.getByRole('link', { name: 'Activity', exact: true }).click()
    await page.getByRole('heading', { name: 'Guest activity' }).waitFor()
    const opened = page.getByRole('link', { name: /Check-in link opened/ })
    const completed = page.getByRole('link', { name: /Check-in completed/ })
    expect(await opened.count()).toBe(1)
    expect(await completed.count()).toBe(1)
    await expectClean(v, 'guest-activity-' + width)
    await page.getByRole('button', { name: 'Check-ins', exact: true }).click()
    expect(await opened.count()).toBe(0)
    await page.evaluate(() =>
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', {
          origin: location.origin,
          data: { type: 'owner-inbox', path: '/admin/activity' },
        }),
      ),
    )
    await opened.waitFor()
    expect(
      await page
        .getByRole('button', { name: 'All', exact: true })
        .getAttribute('aria-pressed'),
    ).toBe('true')
    await completed.click()
    await page.waitForURL('**/admin/stays/' + stay)
    await v.context.close()
  },
)

test('a changed booking with a stale early departure stays visible and points to the owner correction', async () => {
  const id = await seedReportableStay()
  await db.execute(
    sql`update stay set left_early_on=arrival_on-3 where id=${id}`,
  )
  const v = await visit('/admin', 390)
  const { page } = v
  const week = page.getByRole('region', { name: 'Apartment calendar' })
  const stay = week.getByRole('link', { name: /A10.*Review early departure/ })
  expect(await stay.getAttribute('data-length')).toBe('2')
  const flagged = page
    .getByRole('list', { name: 'Reservations', exact: true })
    .getByRole('link', { name: /Needs attention/ })
  expect(await flagged.getAttribute('href')).toBe(`/admin/stays/${id}`)
  await page.getByText('Review early departure', { exact: true }).waitFor()
  await stay.click()
  await page
    .getByText('The saved date falls outside this booking.', { exact: false })
    .waitFor()
  const undo = page.getByRole('button', { name: 'Undo “left early”' })
  await undo.click()
  await undo.waitFor({ state: 'detached' })
  expect(
    await page.getByText('Review early departure', { exact: true }).count(),
  ).toBe(0)
  expect(
    (await db.execute(sql`select left_early_on from stay where id=${id}`))
      .rows[0].left_early_on,
  ).toBe(null)
  await v.context.close()
})

test('past stays beyond 200 are searchable on the phone without leaking the search in the URL', async () => {
  const oldest = await insertStay(db, {
    beds24BookingId: BOOKING_ID_START.adminPhone + 1000,
    arrivalOn: '2024-01-01',
    departureOn: '2024-01-03',
  })
  await Promise.all(
    Array.from({ length: 200 }, (_, i) =>
      insertStay(db, {
        beds24BookingId: BOOKING_ID_START.adminPhone + 1001 + i,
        arrivalOn: '2025-01-03',
        departureOn: '2025-01-06',
      }),
    ),
  )
  const v = await visit('/admin', 390)
  const { page } = v
  await page.getByRole('link', { name: 'Past', exact: true }).click()
  const nav = page.getByRole('navigation', {
    name: 'Past stay pages',
    exact: true,
  })
  await nav
    .getByText('Page 1 of 2. Search and filters apply to this page.')
    .waitFor()
  const search = page.getByRole('searchbox', { name: 'Search stays' })
  const room = page.getByRole('combobox', { name: 'Apartment' })
  await room.selectOption('A10')
  await search.fill(String(oldest.bookingId))
  await page.getByText('No matches on this page.').waitFor()
  await nav.getByRole('link', { name: 'Older stays' }).click()
  await page.locator(`a.booking[href="/admin/stays/${oldest.id}"]`).waitFor()
  expect(await search.inputValue()).toBe(String(oldest.bookingId))
  expect(await room.inputValue()).toBe('A10')
  expect(page.url()).not.toContain(String(oldest.bookingId))
  await expectClean(v, 'past-stays-page-two')
  await nav.getByRole('link', { name: 'Newer stays' }).click()
  await page.getByText('No matches on this page.').waitFor()
  expect(await search.inputValue()).toBe(String(oldest.bookingId))
  expect(page.url()).not.toContain(String(oldest.bookingId))
  await v.context.close()
})

test('a normal alert beyond 200 urgent ones is reachable on the phone and paging works both ways', async () => {
  await db.execute(sql`
    insert into alert(id,kind,severity,dedupe_key,title,body,created_at)
    select gen_random_uuid()::text,'times_not_set','urgent','test-urgent-'||n,'Check the times '||n,'Review check-in times.',now()-interval '1 hour' from generate_series(1,200)n`)
  await db.execute(sql`insert into alert(id,kind,severity,dedupe_key,title,body)
    values (${newId()},'booking_ignored','normal','test-routine','Review a booking','Check the imported booking.')`)
  const v = await visit('/admin/alerts', 390)
  const { page } = v
  const list = page.getByRole('list', { name: 'Open alerts' })
  const next = page
    .getByRole('navigation', { name: 'Alert pages', exact: true })
    .getByRole('link', { name: 'Next' })
  expect(await list.getByRole('heading').count()).toBe(200)
  await next.click()
  await page.waitForURL('**/admin/alerts?page=2')
  await list.getByRole('heading', { name: 'Review a booking' }).waitFor()
  expect(await list.getByRole('heading').count()).toBe(1)
  await expectClean(v, 'alerts-page-two')
  await page
    .getByRole('navigation', { name: 'More alert pages' })
    .getByRole('link', { name: 'Previous' })
    .click()
  await next.waitFor()
  expect(await list.getByRole('heading').count()).toBe(200)
  await v.context.close()
})
test('the calendar opens a stay, pages by week and keeps search off the URL', async () => {
  const id = await seedReportableStay()
  const v = await visit('/admin', 390)
  const { page } = v
  const week = page.getByRole('region', { name: 'Apartment calendar' })
  const stay = week.getByRole('link', { name: /A10/ })
  expect(await stay.getAttribute('href')).toBe('/admin/stays/' + id)
  await expectClean(v, 'admin-stays-phone')
  await week.getByRole('button', { name: 'Next week' }).click()
  expect(await stay.count()).toBe(0)
  await week.getByRole('button', { name: 'Today' }).click()
  const search = page.getByRole('searchbox', { name: 'Search stays' })
  await search.fill('fictional name')
  await page.getByText('No stays match your filters.').waitFor()
  expect(new URL(page.url()).search).toBe('')
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.getByRole('combobox', { name: 'Apartment' }).selectOption('A11')
  await page.getByText('No stays match your filters.').waitFor()
  await stay.click()
  await page.waitForURL('**/admin/stays/' + id)
  await v.context.close()
})
