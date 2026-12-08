// Signs the owner in over HTTP (password, then the authenticator code) and hands the session cookies to a browser
// context, so browser tests can open admin pages without driving the sign-in form.
import type { BrowserContext } from 'playwright'
import { createCookieJar } from './cookie-jar'
import type { CookieJar } from './cookie-jar'
import type { E2eServer } from './server-global-setup'
import { totpCode } from './totp'

async function post(
  server: E2eServer,
  path: string,
  body: Record<string, unknown>,
  jar: CookieJar,
  ip: string,
): Promise<Response> {
  const response = await fetch(`${server.url}/api/auth${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: server.origin,
      'sec-fetch-site': 'same-origin',
      cookie: jar.header(),
      'x-real-ip': ip,
    },
    body: JSON.stringify(body),
  })
  jar.store(response)
  return response
}

/** A cookie jar holding the owner's session. `ip` keeps Better Auth's per-address limits apart between files. */
export async function signInOwner(
  server: E2eServer,
  ip: string,
): Promise<CookieJar> {
  const jar = createCookieJar()
  const signIn = await post(server, '/sign-in/email', server.owner, jar, ip)
  if (!signIn.ok) throw new Error(`Owner sign-in failed: ${signIn.status}`)
  const verified = await post(
    server,
    '/two-factor/verify-totp',
    { code: totpCode(server.setupKey) },
    jar,
    ip,
  )
  if (!verified.ok) throw new Error(`Owner TOTP failed: ${verified.status}`)
  return jar
}

/** Puts the jar's cookies into a browser context for the test server's address (localhost counts as secure). */
export async function addSessionCookies(
  context: BrowserContext,
  server: Pick<E2eServer, 'url'>,
  jar: CookieJar,
): Promise<void> {
  const cookies = jar
    .header()
    .split('; ')
    .filter(Boolean)
    .map((pair) => {
      const separator = pair.indexOf('=')
      return {
        name: pair.slice(0, separator),
        value: pair.slice(separator + 1),
        domain: new URL(server.url).hostname,
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'Lax' as const,
      }
    })
  await context.addCookies(cookies)
}
