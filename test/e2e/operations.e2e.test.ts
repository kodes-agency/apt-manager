// Operations checks against the production build: the owner's session cookie flags (a leaked or cross-site-sent
// session is the break-glass case of the runbook), the request id on every answer, and a refused configuration
// stopping the server at start instead of at the first health check.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { describe, expect, inject, test } from 'vitest'
import { createCookieJar } from '../support/cookie-jar'
import { totpCode } from '../support/totp'

const { url, origin, owner, setupKey } = inject('server')
const databaseUrl = inject('databaseUrl')
const SERVER_ENTRY = '.output/server/index.mjs'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
// An address of its own, so Better Auth's per-address sign-in limits do not mix with other files.
const CLIENT_IP = '203.0.113.201'

async function authPost(
  path: string,
  body: Record<string, unknown>,
  cookie: string,
): Promise<Response> {
  return fetch(`${url}/api/auth${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin,
      'sec-fetch-site': 'same-origin',
      cookie,
      'x-real-ip': CLIENT_IP,
    },
    body: JSON.stringify(body),
  })
}

/** The attributes of one Set-Cookie line, lower-cased names (`httponly`, `secure`, `samesite=lax`, ...). */
function attributesOf(line: string): readonly string[] {
  return line
    .split(';')
    .slice(1)
    .map((part) => part.trim().toLowerCase())
}

describe('the owner session cookie', () => {
  test('is HttpOnly, Secure and SameSite=Lax, like every auth cookie set on the way', async () => {
    const jar = createCookieJar()
    const signIn = await authPost('/sign-in/email', owner, jar.header())
    jar.store(signIn)
    const verified = await authPost(
      '/two-factor/verify-totp',
      { code: totpCode(setupKey) },
      jar.header(),
    )
    expect([signIn.status, verified.status]).toEqual([200, 200])

    const lines = [
      ...signIn.headers.getSetCookie(),
      ...verified.headers.getSetCookie(),
    ].filter((line) => !/max-age=0/i.test(line))
    const session = lines.find((line) => /session_token=/.test(line))
    expect(session).toBeDefined()
    for (const line of lines) {
      const attributes = attributesOf(line)
      expect(attributes).toContain('httponly')
      // BETTER_AUTH_URL is https here, as on Railway, so every auth cookie is Secure.
      expect(attributes).toContain('secure')
      expect(attributes).toContain('samesite=lax')
    }
  })
})

describe('the request id', () => {
  test('every answer carries one, new per request', async () => {
    const first = await fetch(`${url}/healthz`)
    const second = await fetch(`${url}/healthz`)
    expect(await first.text()).toBe('ok')
    expect(first.headers.get('x-request-id')).toMatch(UUID)
    expect(second.headers.get('x-request-id')).not.toBe(
      first.headers.get('x-request-id'),
    )
  })

  test("the edge's own id is kept when it is a plain token, and replaced when it is not", async () => {
    const kept = await fetch(`${url}/healthz`, {
      headers: { 'x-request-id': 'edge-id-1234abcd' },
    })
    const replaced = await fetch(`${url}/healthz`, {
      headers: { 'x-request-id': 'x'.repeat(200) },
    })
    expect(kept.headers.get('x-request-id')).toBe('edge-id-1234abcd')
    expect(replaced.headers.get('x-request-id')).toMatch(UUID)
  })
})

describe('the server timing', () => {
  test('every answer says how long the server took, as the total only', async () => {
    const answer = await fetch(`${url}/healthz`)

    expect(answer.headers.get('server-timing')).toMatch(/^total;dur=\d+\.\d$/)
  })
})

describe('a refused configuration', () => {
  test('stops the server at start, names the variable and never echoes its value', async () => {
    const badUrl = 'http://admin.example.test'
    const server = spawn(process.execPath, [SERVER_ENTRY], {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        PORT: '0',
        DATABASE_URL: databaseUrl,
        BEDS24_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
        BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
        // Plain http on a host that is not this machine: refused.
        BETTER_AUTH_URL: badUrl,
        DATA_KEY_V1: randomBytes(32).toString('hex'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    server.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
    server.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()))

    const [code] = (await once(server, 'exit')) as [number | null]

    expect(code).toBe(1)
    expect(output).toMatch(/"event":"config_invalid"/)
    expect(output).toMatch(/BETTER_AUTH_URL: invalid/)
    expect(output).not.toContain(badUrl)
  })
})
