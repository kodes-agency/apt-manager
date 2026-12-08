// The nonce-based Content-Security-Policy (src/platform/csp.ts) in real browsers against the production build:
// each page loads and hydrates with no CSP violation, every inline script carries the nonce of its own response,
// and each response gets a new nonce. Answers that are not pages carry a policy with no nonce.
//
// Violations are seen two ways: `securitypolicyviolation` events (recorded by a script Playwright adds before the
// page's own, which CSP does not cover) and the browser's console errors ("Refused to …").
import { chromium, webkit } from 'playwright'
import type { Browser, BrowserType, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'

const { url, origin, overviewFnId } = inject('server')
const NONCE_SOURCE = /'nonce-([A-Za-z0-9+/]+={0,2})'/
const CSP_CONSOLE_ERROR = /content security policy|refused to/i

declare global {
  interface Window {
    __cspViolations?: Array<string>
  }
}

function nonceOf(policy: string | null): string | undefined {
  return policy ? NONCE_SOURCE.exec(policy)?.[1] : undefined
}

/** The opening tags of every inline <script> and every <style> in the HTML the server sent. */
function inlineTags(html: string): Array<string> {
  const scripts = html.match(/<script\b[^>]*>/gi) ?? []
  const styles = html.match(/<style\b[^>]*>/gi) ?? []
  return [...scripts.filter((tag) => !/\bsrc=/i.test(tag)), ...styles]
}

interface Visit {
  readonly page: Page
  readonly nonce: string | undefined
  readonly html: string
  readonly consoleErrors: Array<string>
}

/** React marks the elements it hydrated; none are marked if its scripts were blocked. */
async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const main = document.querySelector('main')
    return (
      main !== null &&
      Object.keys(main).some((key) => key.startsWith('__reactFiber$'))
    )
  })
}

async function violations(page: Page): Promise<Array<string>> {
  return page.evaluate(() => window.__cspViolations ?? [])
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

  async function visit(path: string): Promise<Visit> {
    const page = await (await browser.newContext()).newPage()
    await page.addInitScript(() => {
      window.__cspViolations = []
      document.addEventListener('securitypolicyviolation', (event) => {
        window.__cspViolations?.push(
          `${event.violatedDirective} ${event.blockedURI}`,
        )
      })
    })
    const consoleErrors: Array<string> = []
    page.on('console', (message) => {
      if (message.type() === 'error' && CSP_CONSOLE_ERROR.test(message.text()))
        consoleErrors.push(message.text())
    })
    const response = await page.goto(`${url}${path}`)
    if (!response) throw new Error(`No response for ${path}`)
    return {
      page,
      nonce: nonceOf(response.headers()['content-security-policy'] ?? null),
      html: await response.text(),
      consoleErrors,
    }
  }

  /** The page runs with no violation, and every inline script it was sent carries this response's nonce. */
  async function expectCleanPage({ page, nonce, html, consoleErrors }: Visit) {
    expect(nonce).toBeDefined()
    const tags = inlineTags(html)
    expect(tags.length).toBeGreaterThan(0)
    for (const tag of tags) expect(tag).toContain(`nonce="${nonce}"`)
    // The browser hides the attribute after it checked it, but keeps the value on the element.
    const domNonces = await page.evaluate(() =>
      [...document.querySelectorAll('script:not([src])')].map(
        (script) => (script as HTMLScriptElement).nonce,
      ),
    )
    for (const domNonce of domNonces) expect(domNonce).toBe(nonce)
    expect(await violations(page)).toEqual([])
    expect(consoleErrors).toEqual([])
  }

  test('the landing page hydrates with no violation', async () => {
    const landing = await visit('/')
    await waitForHydration(landing.page)
    await expectCleanPage(landing)
    await landing.page.context().close()
  })

  test('the sign-in page hydrates and reaches the auth API with no violation', async () => {
    const signIn = await visit('/admin/login')
    await waitForHydration(signIn.page)
    const { page } = signIn
    await page.getByLabel('Email').fill('nobody@example.test')
    await page.getByLabel('Password').fill('not the password')
    await page.getByRole('button', { name: 'Continue' }).click()
    // Only the hydrated form shows an error; without its scripts the browser would submit the form itself.
    // (Refused either way: the browser's origin is not the public one, see server-global-setup.ts.)
    await expect.poll(() => page.getByRole('alert').textContent()).not.toBe('')
    await expectCleanPage(signIn)
    await page.context().close()
  })

  test('the offline test page hydrates and saves itself with no violation', async () => {
    const offline = await visit('/offline-check')
    await offline.page.getByText('Saved on this phone').waitFor()
    await expectCleanPage(offline)
    await offline.page.context().close()
  })

  test('each response gets its own nonce', async () => {
    const first = await visit('/')
    const second = await visit('/')
    expect(first.nonce).toBeDefined()
    expect(second.nonce).toBeDefined()
    expect(second.nonce).not.toBe(first.nonce)
    await first.page.context().close()
    await second.page.context().close()
  })
})

describe('answers that are not pages', () => {
  test.each([
    ['an auth answer', '/api/auth/get-session', {}],
    [
      'a server function answer',
      `/_serverFn/${overviewFnId}`,
      {
        'x-tsr-serverFn': 'true',
        accept: 'application/json',
        origin,
        'sec-fetch-site': 'same-origin',
      },
    ],
  ])('%s may load nothing and has no nonce', async (_label, path, headers) => {
    const response = await fetch(`${url}${path}`, { headers })
    const policy = response.headers.get('content-security-policy')
    expect(policy).toContain("default-src 'none'")
    expect(policy).not.toContain('nonce-')
  })

  test('a static file has a policy with no nonce', async () => {
    const response = await fetch(`${url}/sw.js`)
    expect(response.status).toBe(200)
    const policy = response.headers.get('content-security-policy')
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).not.toContain('nonce-')
  })
})

describe('the guest check-in page', () => {
  // The policy and the camera depend on the path alone (a dead token still gets them).
  test('adds WebAssembly and turns the camera on, with no blob: images or workers', async () => {
    const response = await fetch(`${url}/s/some-token/check-in`)
    const policy = response.headers.get('content-security-policy')
    expect(policy).toContain("'wasm-unsafe-eval'")
    // The camera shows through video.srcObject, so no blob: URL is needed (review MR-6).
    expect(policy).not.toContain('blob:')
    expect(policy).toMatch(/worker-src 'self'(;|$)/)
    expect(response.headers.get('permissions-policy')).toContain(
      'camera=(self)',
    )
  })
})
