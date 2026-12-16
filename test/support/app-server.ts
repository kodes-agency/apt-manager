// Starts and stops the production build (.output) the way Railway runs it, for end-to-end tests. Run `pnpm build`
// first (pnpm test:e2e does). Used by server-global-setup.ts and by tests that need a server with other settings.
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { createAuth } from '#/platform/auth/auth'
import { createOwner } from '#/platform/auth/create-owner'
import * as authSchema from '#/platform/db/auth-schema'

const SERVER_ENTRY = '.output/server/index.mjs'
const SERVER_MANIFEST = '.output/server/_ssr/ssr.mjs'
const STARTUP_TIMEOUT_MS = 15_000
const POLL_MS = 100
// srvx drains requests for up to 5 s, and pg closes idle connections after 10 s.
const SHUTDOWN_TIMEOUT_MS = 15_000

export interface OwnerLogin {
  readonly name: string
  readonly email: string
  readonly password: string
}

/** The production id of a server function, from the build's server function manifest. */
export async function serverFnId(functionName: string): Promise<string> {
  const source = await readFile(SERVER_MANIFEST, 'utf8')
  const match = new RegExp(
    `"([0-9a-f]{64})":\\s*\\{\\s*functionName:\\s*"${functionName}_createServerFn_handler"`,
  ).exec(source)
  if (!match?.[1]) {
    throw new Error(`No server function ${functionName} in ${SERVER_MANIFEST}`)
  }
  return match[1]
}

/** Creates the owner account as `pnpm owner:create` does (authenticator app on); returns its setup key. */
export async function createOwnerAccount(
  databaseUrl: string,
  auth: { readonly secret: string; readonly baseURL: string },
  owner: OwnerLogin,
): Promise<string> {
  const db = drizzle(databaseUrl, { schema: authSchema })
  try {
    const bootstrap = createAuth(db, { ...auth, ownerBootstrap: true })
    const { setupKey } = await createOwner(bootstrap, db, owner)
    return setupKey
  } finally {
    await db.$client.end()
  }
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
export async function stopServer(server: ChildProcess | null): Promise<void> {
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

export interface AppServer {
  readonly process: ChildProcess
  /** Where the server listens */
  readonly url: string
}

/**
 * Starts the build with exactly these variables (plus PATH, NODE_ENV=production and PORT=0) and waits until it is
 * healthy. `onSpawn` gets the process at once, so the caller can stop it even if start-up fails.
 */
export async function startAppServer(
  env: Readonly<Record<string, string>>,
  onSpawn: (server: ChildProcess) => void,
): Promise<AppServer> {
  // Protect timer callbacks as well as sends initiated by the browser.
  const server = spawn(
    process.execPath,
    ['--import', './test/support/isolated-server-fetch.ts', SERVER_ENTRY],
    {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        PORT: '0',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  )
  onSpawn(server)
  const url = await waitForListening(server)
  await waitUntilHealthy(url)
  return { process: server, url }
}
