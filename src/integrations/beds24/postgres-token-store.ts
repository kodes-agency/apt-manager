// The Beds24 access token in `integration_state` (docs/data-model.md): the token encrypted in `value_enc` with the
// field cipher (additional data: table, column, and the row key as the row id), its expiry in `expires_at`. A value
// that does not decrypt (moved, other key) reads as "no token", so the cache simply fetches a new one.
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import {
  FieldDecryptionError,
  decryptJson,
  encryptJson,
} from '#/platform/crypto/field-encryption'
import type {
  FieldCipher,
  FieldLocation,
} from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { integrationState } from '#/platform/db/schema'
import { logError } from '#/platform/log'
import { assertStateKey } from '#/platform/state/keys'
import type { StateKey } from '#/platform/state/keys'
import type { AccessToken, TokenStore } from './token-store'

export const BEDS24_ACCESS_TOKEN_KEY = 'beds24.access_token' satisfies StateKey

/** The Drizzle client (or a transaction). */
export type IntegrationStateDb = AppDb

const storedTokenSchema = z.object({ token: z.string().min(1) })

export function createPostgresTokenStore(
  db: IntegrationStateDb,
  cipher: FieldCipher,
  key: StateKey = BEDS24_ACCESS_TOKEN_KEY,
): TokenStore {
  // The table is read here directly (the token is in `value_enc`), so the key is checked against keys.ts here too.
  assertStateKey(key)
  const where: FieldLocation = {
    table: 'integration_state',
    column: 'value_enc',
    rowId: key,
  }

  async function get(): Promise<AccessToken | null> {
    const rows = await db
      .select({
        valueEnc: integrationState.valueEnc,
        expiresAt: integrationState.expiresAt,
      })
      .from(integrationState)
      .where(eq(integrationState.key, key))
    const row = rows.at(0)
    if (!row?.valueEnc || !row.expiresAt) return null
    try {
      const { token } = decryptJson(
        cipher,
        where,
        storedTokenSchema,
        row.valueEnc,
      )
      return { token, expiresAt: row.expiresAt }
    } catch (error) {
      if (!(error instanceof FieldDecryptionError)) throw error
      logError('beds24_token_unreadable', error)
      return null
    }
  }

  async function set(token: AccessToken): Promise<void> {
    const valueEnc = encryptJson(cipher, where, storedTokenSchema, {
      token: token.token,
    })
    const values = { valueEnc, value: null, expiresAt: token.expiresAt }
    await db
      .insert(integrationState)
      .values({ key, ...values })
      .onConflictDoUpdate({
        target: integrationState.key,
        set: { ...values, updatedAt: new Date() },
      })
  }

  return Object.freeze({ get, set })
}
