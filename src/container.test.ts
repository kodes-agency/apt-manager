// The composition root's SwitchBot wiring, with no network: each job run gets its own adapter, so the calls one run
// stores are its own even when the daily job and the 5-minute job run at once (C2).
import { drizzle } from 'drizzle-orm/node-postgres'
import { describe, expect, test } from 'vitest'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { buildServices } from './container'
import type { ContainerConfig } from './container-config'

const CONFIG: ContainerConfig = {
  adminOrigin: 'https://admin.example.test',
  guestOrigin: null,
  webhookSecret: 'w'.repeat(32),
  beds24: null,
  switchbot: {
    token: 'token',
    secret: 'secret',
    prefix: 'aptm-t-',
    cleanupEnabled: false,
  },
  telegram: null,
  email: null,
  healthcheckUrl: null,
}

// Never connected: building the services makes no query.
const db = drizzle('postgres://unused@127.0.0.1:1/unused')
const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 7) },
})

describe('buildServices: SwitchBot', () => {
  test('each run opens its own adapter with its own call count (C2)', () => {
    const access = buildServices(CONFIG, db, cipher).access
    if (access === null) throw new Error('switchbot not configured')

    const first = access.openRun()
    const second = access.openRun()

    expect(first.provider).not.toBe(second.provider)
    expect(first.callCount().calls).toBe(0)
    expect(second.callCount().calls).toBe(0)
  })

  test('no SwitchBot env: no access services', () => {
    expect(
      buildServices({ ...CONFIG, switchbot: null }, db, cipher).access,
    ).toBeNull()
  })
})
