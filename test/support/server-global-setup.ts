// End-to-end tests: the production build (.output) against a throwaway database with the owner account in it.
// Run `pnpm build` first (pnpm test:e2e does).
//
// Like production behind Railway's edge, the public origin (BETTER_AUTH_URL, https) differs from the address the
// server listens on (http://localhost:<port>): tests send requests to `url` with the `origin` header browsers send.
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { TestProject } from 'vitest/node'
import { createAuth } from '#/platform/auth/auth'
import { createOwner } from '#/platform/auth/create-owner'
import * as authSchema from '#/platform/db/auth-schema'
import { createTestDatabase } from './test-database'
import type { TestDatabase } from './test-database'

const SERVER_ENTRY = '.output/server/index.mjs'
const SERVER_MANIFEST = '.output/server/_ssr/ssr.mjs'
const PUBLIC_ORIGIN = 'https://admin.example.test'
const STARTUP_TIMEOUT_MS = 15_000
const POLL_MS = 100
// srvx drains requests for up to 5 s, and pg closes idle connections after 10 s.
const SHUTDOWN_TIMEOUT_MS = 15_000

export interface E2eServer {
  /** Where the server listens */
  readonly url: string
  /** The public origin browsers send (BETTER_AUTH_URL) */
  readonly origin: string
  readonly overviewFnId: string
  readonly owner: { name: string; email: string; password: string }
  /** The owner's authenticator setup key (TOTP is on from the start) */
  readonly setupKey: string
  readonly webhookSecret: string
}

declare module 'vitest' {
  export interface ProvidedContext {
    /** The throwaway database the server runs on, so a test can insert stays, links and settings. */
    databaseUrl: string
    /** `DATA_KEY_V1` of that server, so a test can encrypt a value the way the app reads it. */
    dataKeyV1: string
  }
}

declare module 'vitest' {
  export interface ProvidedContext {
    server: E2eServer
  }
}

/** The production id of a server function, from the build's server function manifest. */
async function serverFnId(functionName: string): Promise<string> {
  const source = await readFile(SERVER_MANIFEST, 'utf8')
  const match = new RegExp(
    `"([0-9a-f]{64})":\\s*\\{\\s*functionName:\\s*"${functionName}_createServerFn_handler"`,
  ).exec(source)
  if (!match?.[1]) {
    throw new Error(`No server function ${functionName} in ${SERVER_MANIFEST}`)
  }
  return match[1]
}

/** Resolves with the URL the server prints once it listens (it picks a free port itself: PORT=0). */
function waitForListening(server: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = ''
    const timer = setTimeout(
      () => reject(new Error('The server did not start listening')),
      STARTUP_TIMEOUT_MS,
    )
    server.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`The server exited (${code}) before listening`))
    })
    server.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString()
      const match = /Listening on: (http:\/\/localhost:\d+)/.exec(output)
      if (match?.[1]) {
        clearTimeout(timer)
        resolve(match[1])
      }
    })
  })
}

async function waitUntilHealthy(url: string): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS
  while (Date.now() < deadline) {
    const response = await fetch(`${url}/healthz`).catch(() => null)
    if (response?.ok) return
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  throw new Error('The server did not become healthy')
}

/**
 * Stops the server the way Railway does (SIGTERM). It must end on its own: a timer that keeps it alive (a
 * scheduler, for example) would keep the old container running on every deploy.
 */
async function stopServer(server: ChildProcess | null): Promise<void> {
  if (!server || server.exitCode !== null || server.signalCode !== null) return
  const exited = once(server, 'exit').then(() => true)
  server.kill('SIGTERM')
  const timeout = new Promise<false>((resolve) =>
    setTimeout(() => resolve(false), SHUTDOWN_TIMEOUT_MS).unref(),
  )
  if (await Promise.race([exited, timeout])) return
  server.kill('SIGKILL')
  throw new Error(
    `The server was still running ${SHUTDOWN_TIMEOUT_MS / 1000} s after SIGTERM`,
  )
}

export default async function setup(project: TestProject) {
  const overviewFnId = await serverFnId('getAdminOverview')
  const database: TestDatabase = await createTestDatabase()
  let server: ChildProcess | null = null
  const stop = async () => {
    try {
      await stopServer(server)
    } finally {
      await database.drop()
    }
  }

  try {
    const owner = {
      name: 'Owner',
      email: 'owner@example.test',
      password: randomBytes(18).toString('base64url'),
    }
    const env = {
      DATABASE_URL: database.url,
      BEDS24_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
      BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
      BETTER_AUTH_URL: PUBLIC_ORIGIN,
      DATA_KEY_V1: randomBytes(32).toString('hex'),
    }

    const db = drizzle(database.url, { schema: authSchema })
    let setupKey: string
    try {
      const bootstrap = createAuth(db, {
        secret: env.BETTER_AUTH_SECRET,
        baseURL: PUBLIC_ORIGIN,
        ownerBootstrap: true,
      })
      ;({ setupKey } = await createOwner(bootstrap, db, owner))
    } finally {
      await db.$client.end()
    }

    server = spawn(process.execPath, [SERVER_ENTRY], {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        PORT: '0',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const url = await waitForListening(server)
    await waitUntilHealthy(url)

    project.provide('databaseUrl', database.url)
    project.provide('dataKeyV1', env.DATA_KEY_V1)
    project.provide('server', {
      url,
      origin: PUBLIC_ORIGIN,
      overviewFnId,
      owner,
      setupKey,
      webhookSecret: env.BEDS24_WEBHOOK_SECRET,
    })
  } catch (error: unknown) {
    await stop()
    throw error
  }
  return stop
}
