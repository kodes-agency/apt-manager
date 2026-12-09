// The Beds24 access token in integration_state against a real Postgres: encrypted at rest, bound to its row key.
import { randomBytes } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { integrationState } from '#/platform/db/schema'
import {
  BEDS24_ACCESS_TOKEN_KEY,
  createPostgresTokenStore,
} from './postgres-token-store'

const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: randomBytes(32) },
})
const TOKEN = {
  token: 'T'.repeat(160),
  expiresAt: new Date('2026-12-09T10:00:00Z'),
}

beforeEach(async () => {
  await db.execute(sql`delete from integration_state`)
})

afterAll(async () => {
  await db.execute(sql`delete from integration_state`)
  await db.$client.end()
})

async function rowOf(key: string) {
  const rows = await db
    .select()
    .from(integrationState)
    .where(eq(integrationState.key, key))
  return rows.at(0)
}

describe('createPostgresTokenStore', () => {
  test('is empty before the first token', async () => {
    expect(await createPostgresTokenStore(db, cipher).get()).toBeNull()
  })

  test('saves the token encrypted with its expiry, and reads it back', async () => {
    const store = createPostgresTokenStore(db, cipher)
    await store.set(TOKEN)
    expect(await store.get()).toEqual(TOKEN)
    const row = await rowOf(BEDS24_ACCESS_TOKEN_KEY)
    expect(row?.expiresAt).toEqual(TOKEN.expiresAt)
    expect(row?.valueEnc).toMatch(/^v1\./)
    expect(row?.valueEnc).not.toContain('TTTT')
    expect(row?.value).toBeNull()
  })

  test('a second token replaces the first in the same row', async () => {
    const store = createPostgresTokenStore(db, cipher)
    await store.set(TOKEN)
    const next = {
      token: 'U'.repeat(160),
      expiresAt: new Date('2026-12-10T10:00:00Z'),
    }
    await store.set(next)
    expect(await store.get()).toEqual(next)
    const count = await db.$count(integrationState)
    expect(count).toBe(1)
  })

  test('a replaced token moves updated_at on (the upsert does not stamp it by hand)', async () => {
    const store = createPostgresTokenStore(db, cipher)
    await store.set(TOKEN)
    const old = new Date('2020-01-01T00:00:00Z')
    await db
      .update(integrationState)
      .set({ updatedAt: old })
      .where(eq(integrationState.key, BEDS24_ACCESS_TOKEN_KEY))
    await store.set({ ...TOKEN, token: 'V'.repeat(160) })
    const row = await rowOf(BEDS24_ACCESS_TOKEN_KEY)
    expect(row?.updatedAt.getTime()).toBeGreaterThan(old.getTime())
  })

  test('a value moved to another key does not decrypt and reads as no token', async () => {
    await createPostgresTokenStore(db, cipher).set(TOKEN)
    const row = await rowOf(BEDS24_ACCESS_TOKEN_KEY)
    // Any other registered key: the store reads only registered ones.
    await db.insert(integrationState).values({
      key: 'beds24.credits',
      valueEnc: row?.valueEnc,
      expiresAt: TOKEN.expiresAt,
    })
    expect(
      await createPostgresTokenStore(db, cipher, 'beds24.credits').get(),
    ).toBeNull()
  })

  test('a row without a value or expiry reads as no token', async () => {
    await db.insert(integrationState).values({ key: BEDS24_ACCESS_TOKEN_KEY })
    expect(await createPostgresTokenStore(db, cipher).get()).toBeNull()
  })

  test('another key ring cannot read the token', async () => {
    await createPostgresTokenStore(db, cipher).set(TOKEN)
    const other = createFieldCipher({
      current: 'v1',
      keys: { v1: randomBytes(32) },
    })
    expect(await createPostgresTokenStore(db, other).get()).toBeNull()
  })
})
