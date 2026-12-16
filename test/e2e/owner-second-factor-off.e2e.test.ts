// OWNER_SECOND_FACTOR=off against the production build, on its own throwaway database and server (the shared one in
// server-global-setup.ts keeps the second factor on): the password alone signs in, the admin works and says so on
// every page, adding a passkey is refused, and a request without a session is still refused.
import type { ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chromium } from 'playwright'
import type { Browser } from 'playwright'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  createOwnerAccount,
  serverFnId,
  startAppServer,
  stopServer,
} from '../support/app-server'
import { createCookieJar } from '../support/cookie-jar'
import type { CookieJar } from '../support/cookie-jar'
import '../support/locator-matchers'
import { addSessionCookies } from '../support/owner-session'
import { createTestDatabase } from '../support/test-database'
import type { TestDatabase } from '../support/test-database'

const ORIGIN = 'https://admin.example.test'
const IP = '198.51.100.77'
const OWNER = {
  name: 'Owner',
  email: 'owner@example.test',
  password: randomBytes(18).toString('base64url'),
}

let database: TestDatabase | null = null
let serverProcess: ChildProcess | null = null
let browser: Browser | null = null
let url = ''
let overviewFnId = ''
let jar: CookieJar
let signIn: { status: number; data: Record<string, unknown> }

function headers(cookies: CookieJar): Record<string, string> {
  return {
    origin: ORIGIN,
    'sec-fetch-site': 'same-origin',
    cookie: cookies.header(),
    'x-real-ip': IP,
  }
}

async function auth(
  path: string,
  cookies: CookieJar,
  body?: Record<string, unknown>,
): Promise<Response> {
  const response = await fetch(`${url}/api/auth${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...headers(cookies) },
    body: body ? JSON.stringify(body) : undefined,
  })
  cookies.store(response)
  return response
}

function callOverview(cookies: CookieJar): Promise<Response> {
  return fetch(`${url}/_serverFn/${overviewFnId}`, {
    headers: {
      'x-tsr-serverFn': 'true',
      accept: 'application/json',
      ...headers(cookies),
    },
  })
}

beforeAll(async () => {
  overviewFnId = await serverFnId('getAdminOverview')
  database = await createTestDatabase()
  const secret = randomBytes(32).toString('hex')
  await createOwnerAccount(database.url, { secret, baseURL: ORIGIN }, OWNER)
  ;({ url } = await startAppServer(
    {
      DATABASE_URL: database.url,
      BEDS24_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
      BETTER_AUTH_SECRET: secret,
      BETTER_AUTH_URL: ORIGIN,
      DATA_KEY_V1: randomBytes(32).toString('hex'),
      OWNER_SECOND_FACTOR: 'off',
    },
    (spawned) => {
      serverProcess = spawned
    },
  ))
  jar = createCookieJar()
  const response = await auth('/sign-in/email', jar, {
    email: OWNER.email,
    password: OWNER.password,
  })
  signIn = { status: response.status, data: await response.json() }
  browser = await chromium.launch()
})

afterAll(async () => {
  await browser?.close()
  try {
    await stopServer(serverProcess)
  } finally {
    await database?.drop()
  }
})

describe('with the second factor switched off', () => {
  test('the password alone signs in and opens the admin server functions', async () => {
    expect(signIn.status).toBe(200)
    expect(signIn.data).not.toHaveProperty('twoFactorRedirect')
    expect((await callOverview(jar)).status).toBe(200)
  })

  test('a request without the owner session is still refused', async () => {
    expect((await callOverview(createCookieJar())).status).toBe(401)
  })

  test('adding a passkey is refused', async () => {
    const options = await auth('/passkey/generate-register-options', jar)
    expect(options.status).toBe(404)
    const registration = await auth('/passkey/verify-registration', jar, {
      response: {},
    })
    expect(registration.status).toBe(404)
  })

  test('every admin page warns that the password alone signs in, and Security offers no new passkey', async () => {
    const context = await browser!.newContext()
    await addSessionCookies(context, { url }, jar)
    const page = await context.newPage()

    await page.goto(`${url}/admin`)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Stays' }),
    ).toBeVisible()
    await expect(
      page.getByText('Sign-in asks for the password only'),
    ).toBeVisible()
    // The job health summary only shows once the layout's admin data loaded.
    await expect(
      page.getByText(/^(Jobs on time|\d+ jobs? stale)$/),
    ).toBeVisible()

    await page.goto(`${url}/admin/security`)
    await expect(
      page.getByText('Switched off on this server for testing'),
    ).toBeVisible()
    await expect(page.getByText('Adding a passkey is off')).toBeVisible()
    expect(
      await page
        .getByRole('button', { name: 'Add a passkey on this device' })
        .count(),
    ).toBe(0)
    await page.goto(`${url}/admin/notifications`)
    await expect(page.getByText('Phone notifications are paused')).toBeVisible()
    expect(
      await page.getByRole('button', { name: 'Turn on notifications' }).count(),
    ).toBe(0)
    await context.close()
  })
})
