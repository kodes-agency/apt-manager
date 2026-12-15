// The old site only sends people on to the current owner site. All requests in this suite
// go to the local production build and the throwaway owner account.
import { get } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { chromium } from 'playwright'
import { expect, inject, test } from 'vitest'
import { newId } from '#/shared/ids'
import { hydrated } from '../support/page-helpers'
import { totpCode } from '../support/totp'

const server = inject('server')
const former = 'previous.example.test'

test('an email on the old host reaches the same stay on the new host, then asks for sign-in', async () => {
  const stay = `/admin/stays/${newId()}`
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(server.url + stay, { headers: { host: former } }, resolve).on(
      'error',
      reject,
    )
  })
  response.resume()
  expect(response.statusCode).toBe(307)
  expect(response.headers.location).toBe(server.origin + stay)
  expect(response.headers['cache-control']).toBe('no-store')
  expect(response.headers['referrer-policy']).toBe('no-referrer')
  expect(response.headers['x-frame-options']).toBe('DENY')
  const page = await fetch(server.url + stay, { redirect: 'manual' })
  expect(page.status).toBe(307)
  const login = new URL(page.headers.get('location')!, server.url)
  expect(login.pathname).toBe('/admin/login')
  expect(login.searchParams.get('next')).toBe(stay)
})

test('the previous domain cannot make authenticated requests to the new site', async () => {
  const result = await fetch(server.url + '/api/auth/sign-in/email', {
    method: 'POST',
    headers: {
      origin: 'https://' + former,
      'content-type': 'application/json',
    },
    body: '{}',
    redirect: 'manual',
  })
  expect(result.status).toBe(403)
})

const stay = `/admin/stays/${newId()}`
let address = 190
test.each([
  [
    'Wi-Fi settings',
    '/admin/settings#guest-wifi',
    '#guest-wifi',
    '/admin/settings#guest-wifi',
  ],
  ['a stay', stay, '#stay-missing', stay],
  [
    'an untrusted next parameter',
    '/admin/login?next=//invalid.example.test',
    '#stays-heading',
    '/admin',
  ],
])(
  'password and authenticator sign-in handles %s',
  async (_title, start, heading, destination) => {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage()
      page.setDefaultTimeout(7500)
      const ip = `198.51.100.${++address}`
      const outside: string[] = []
      await page.route('**/*', (route) => {
        const origin = new URL(route.request().url()).origin
        if (origin === server.url) return route.continue()
        outside.push(origin)
        return route.abort()
      })
      // The local HTTP listener sits behind the public HTTPS address in production.
      await page.route('**/api/auth/**', async (route) => {
        const response = await route.fetch({
          headers: {
            ...route.request().headers(),
            origin: server.origin,
            'x-real-ip': ip,
          },
        })
        await route.fulfill({ response })
      })
      await page.goto(server.url + start)
      await hydrated(page)
      expect(new URL(page.url()).pathname).toBe('/admin/login')
      await page.locator('input[name=email]').fill(server.owner.email)
      await page.locator('input[name=password]').fill(server.owner.password)
      await page.getByRole('button', { name: 'Continue' }).click()
      const input = page.locator('input[name=code]')
      await input.waitFor({ timeout: 5000 })
      await input.fill(totpCode(server.setupKey))
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await page.locator(heading).waitFor({ timeout: 7500 })
      expect(page.url()).toBe(server.url + destination)
      expect(outside).toEqual([])
    } finally {
      await browser.close()
    }
  },
)
