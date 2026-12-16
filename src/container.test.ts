// The composition root's SwitchBot wiring, with no network: each job run gets its own adapter, so the calls one run
// stores are its own even when the daily job and the 5-minute job run at once.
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
  healthcheck: null,
  isProduction: false,
  environmentName: 'local',
  doorCodesEnabled: true,
  guestMessagesEnabled: true,
  guestLinkChatEnabled: false,
  ownerPushEnabled: true,
}

// Never connected: building the services makes no query.
const db = drizzle('postgres://unused@127.0.0.1:1/unused')
const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 7) },
})
const ROW_HASH_KEY = new Uint8Array(32).fill(9)

describe('buildServices: ЕСТИ', () => {
  test('the export gets its channel and row-hash key from the services, not from env', () => {
    const services = buildServices(CONFIG, db, cipher, ROW_HASH_KEY)

    expect(services.rowHashKey).toBe(ROW_HASH_KEY)
    expect(services.estiChannel.mode).toBe('manual_file')
  })
})

describe('buildServices: SwitchBot', () => {
  test('each run opens its own adapter with its own call count (C2)', () => {
    const access = buildServices(CONFIG, db, cipher, ROW_HASH_KEY).access
    if (access === null) throw new Error('switchbot not configured')

    const first = access.openRun()
    const second = access.openRun()

    expect(first.provider).not.toBe(second.provider)
    expect(first.callCount().calls).toBe(0)
    expect(second.callCount().calls).toBe(0)
  })

  test('no SwitchBot env: no access services', () => {
    expect(
      buildServices({ ...CONFIG, switchbot: null }, db, cipher, ROW_HASH_KEY)
        .access,
    ).toBeNull()
  })
})

describe('buildServices: Beds24 writes', () => {
  const withBeds24 = (writesEnabled: boolean): ContainerConfig => ({
    ...CONFIG,
    isProduction: writesEnabled,
    beds24: { refreshToken: 'r'.repeat(40), writesEnabled },
  })

  test('carry the environment into the services', () => {
    const on = buildServices(withBeds24(true), db, cipher, ROW_HASH_KEY)
    const off = buildServices(withBeds24(false), db, cipher, ROW_HASH_KEY)
    expect([on.isProduction, on.beds24WritesEnabled]).toEqual([true, true])
    expect([off.isProduction, off.beds24WritesEnabled]).toEqual([false, false])
  })

  test('outside production the writers make no HTTP call', async () => {
    const calls: string[] = []
    const real = globalThis.fetch
    globalThis.fetch = (input) => {
      calls.push(String(input))
      return Promise.reject(new Error('no network in tests'))
    }
    try {
      const services = buildServices(
        withBeds24(false),
        db,
        cipher,
        ROW_HASH_KEY,
      )
      const write = {
        bookingId: 81000001,
        infoItemId: null,
        url: 'https://stay.example.test/s/abc',
      }
      const results = [
        await services.bookingSource?.(369898).writeGuestLink(write),
        await services.linkWriter?.(369898).writeGuestLink(write),
        await services.guestMessenger?.sendGuestMessage({
          bookingId: 81000001,
          text: 'code 123456',
        }),
      ]
      for (const result of results) {
        expect(result).toMatchObject({
          ok: false,
          error: { kind: 'rejected' },
        })
      }
      expect(calls).toEqual([])
    } finally {
      globalThis.fetch = real
    }
  })
})

describe('buildServices: owner alerts', () => {
  test('password-only mode removes the push provider from both jobs and owner operations', () => {
    expect(
      buildServices(CONFIG, db, cipher, ROW_HASH_KEY).ownerPush,
    ).toBeDefined()
    expect(
      buildServices(
        { ...CONFIG, ownerPushEnabled: false },
        db,
        cipher,
        ROW_HASH_KEY,
      ).ownerPush,
    ).toBeUndefined()
  })
  test('the SES and CloudWatch settings select distinct signed endpoints and preserve both pauses', async () => {
    const aws = {
      accessKeyId: 'fixture-id',
      secretAccessKey: 'fixture-secret',
      region: 'eu-west-3',
    }
    const services = buildServices(
      {
        ...CONFIG,
        isProduction: true,
        environmentName: 'production',
        email: {
          provider: 'ses',
          ...aws,
          from: 'alerts@example.test',
          to: 'owner@example.test',
        },
        healthcheck: { aws },
        doorCodesEnabled: false,
        guestMessagesEnabled: false,
      },
      db,
      cipher,
      ROW_HASH_KEY,
    )
    const calls: string[] = []
    const real = globalThis.fetch
    globalThis.fetch = (input, init) => {
      const url = new URL(String(input))
      const signed = new Headers(init?.headers)
        .get('authorization')
        ?.includes('AWS4-HMAC-SHA256')
      calls.push(url.hostname + (signed ? ' signed' : ' unsigned'))
      return Promise.resolve(
        url.hostname.startsWith('email.')
          ? Response.json({ MessageId: 'accepted' })
          : new Response('<PutMetricDataResponse/>'),
      )
    }
    try {
      const delivered = await services.notifiers.email?.send({
        title: 'Test',
        text: 'Test',
        urgency: 'normal',
      })
      const ping = await services.pingHealthcheck?.()
      expect(delivered?.ok).toBe(true)
      expect(ping?.ok).toBe(true)
      expect(calls).toEqual([
        'email.eu-west-3.amazonaws.com signed',
        'monitoring.eu-west-3.amazonaws.com signed',
      ])
      expect(services.doorCodesEnabled).toBe(false)
      expect(services.guestMessagesEnabled).toBe(false)
    } finally {
      globalThis.fetch = real
    }
  })
})
