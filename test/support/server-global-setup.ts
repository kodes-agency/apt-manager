// End-to-end tests: the production build (.output) against a throwaway database with the owner account in it.
// Run `pnpm build` first (pnpm test:e2e does).
//
// Like production behind Railway's edge, the public origin (BETTER_AUTH_URL, https) differs from the address the
// server listens on (http://localhost:<port>): tests send requests to `url` with the `origin` header browsers send.
import type { ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import type { TestProject } from 'vitest/node'
import {
  createOwnerAccount,
  serverFnId,
  startAppServer,
  stopServer,
} from './app-server'
import { createTestDatabase } from './test-database'
import type { TestDatabase } from './test-database'

const PUBLIC_ORIGIN = 'https://admin.example.test'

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
      GUIDE_PHOTO_ENDPOINT: 'https://t3.storageapi.dev',
      GUIDE_PHOTO_REGION: 'auto',
      GUIDE_PHOTO_BUCKET: 'guide-test',
      GUIDE_PHOTO_ACCESS_KEY_ID: 'test-id',
      GUIDE_PHOTO_SECRET_ACCESS_KEY: randomBytes(32).toString('hex'),
      BEDS24_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
      BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
      BETTER_AUTH_URL: PUBLIC_ORIGIN,
      PREVIOUS_ADMIN_ORIGIN: 'https://previous.example.test',
      DATA_KEY_V1: randomBytes(32).toString('hex'),
    }

    const setupKey = await createOwnerAccount(
      database.url,
      { secret: env.BETTER_AUTH_SECRET, baseURL: PUBLIC_ORIGIN },
      owner,
    )
    const { url } = await startAppServer(env, (spawned) => {
      server = spawned
    })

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
