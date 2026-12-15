// An isolated database, real owner service worker, and a stand-in for the OS subscription prompt.
// No test enrols the browser with a push service or contacts a provider.
import type { Page } from 'playwright'
import { sql } from 'drizzle-orm'
import { newId } from '#/shared/ids'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { pushSubscription } from '#/integrations/fakes/owner-push'
import { BOOKING_ID_START } from '../support/e2e-booking-ids'
import { hydrated, settled } from '../support/page-helpers'
import {
  endSuite,
  db,
  expectClean,
  resetOps,
  seedReportableStay,
  server,
  startSuite,
  visit,
} from './admin-ops.test-support'

beforeAll(() => startSuite(BOOKING_ID_START.adminPhone, '198.51.100.70'))
beforeEach(resetOps)
afterAll(endSuite)

async function simulatePhone(page: Page, standalone: boolean, deny = false) {
  await page.addInitScript(
    ({ standalone: installed, deny: blocked, data }) => {
      Object.defineProperty(navigator, 'userAgent', {
        value: 'iPhone Mobile Safari',
      })
      Object.defineProperty(navigator, 'standalone', { value: installed })
      let permission = 'default'
      let subscription: object | null = null
      Object.defineProperty(window, 'Notification', {
        value: {
          get permission() {
            return permission
          },
          async requestPermission() {
            document.documentElement.dataset.prompt = 'yes'
            permission = blocked ? 'denied' : 'granted'
            return permission
          },
        },
      })
      Object.defineProperty(PushManager.prototype, 'getSubscription', {
        value: async () => {
          if (permission !== 'granted')
            throw Error('Read subscription before permission')
          return subscription
        },
      })
      Object.defineProperty(PushManager.prototype, 'subscribe', {
        value: async (options: PushSubscriptionOptionsInit) => {
          if (
            permission !== 'granted' ||
            !options.userVisibleOnly ||
            !options.applicationServerKey
          )
            throw Error('Expected opt-in Web Push')
          subscription = {
            endpoint: data.endpoint,
            options,
            toJSON: () => data,
            unsubscribe: async () => {
              subscription = null
              return true
            },
          }
          return subscription
        },
      })
    },
    {
      standalone,
      deny,
      data: pushSubscription('https://web.push.apple.com/synthetic'),
    },
  )
  await page.goto(server.url + '/admin/notifications')
  await hydrated(page)
  await page.getByText('Off on this device', { exact: true }).waitFor()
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
  await page.getByRole('radio', { name: /Urgent only/ }).check()
  await button('Save preference').click()
  await page.getByText('Notification preference saved.').waitFor()
  await settled(page)
  await expectClean(v, 'admin-phone-installed')
  await button('Turn off on this device').click()
  await button('Turn on notifications').waitFor()
  await page.getByText('Off on this device', { exact: true }).waitFor()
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
    await completed.click()
    await page.waitForURL('**/admin/stays/' + stay)
    await v.context.close()
  },
)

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
