// One owner, a handful of devices. Lock this encrypted row for edits only, never during a network call.
// The installation key pair survives deploys and data-key rotation without another secret in the client.
import { ECDH } from 'node:crypto'
import { z } from 'zod'
import {
  decryptJson,
  encryptJson,
  FieldDecryptionError,
} from '#/platform/crypto/field-encryption'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import {
  readEncryptedState,
  writeEncryptedState,
} from '#/platform/state/integration-state'
import { logErrorFields } from '#/platform/log'
import { assertStateKey } from '#/platform/state/keys'
import type { StateKey } from '#/platform/state/keys'
import { allowedEndpoint, DEVICE_TYPES, PUSH_CHOICES } from './index'
import type { SigningKeys } from './index'

const KEY = 'owner_push.registry' satisfies StateKey
assertStateKey(KEY)
const where = { table: 'integration_state', column: 'value_enc', rowId: KEY }
export const DEVICE_LIMIT = 8

function keyBytes(length: number) {
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .max(100)
    .refine((value) => {
      const bytes = Buffer.from(value, 'base64url')
      return bytes.length === length && bytes.toString('base64url') === value
    })
}
const publicKey = keyBytes(65).refine((value) => {
  try {
    const bytes = Buffer.from(value, 'base64url')
    const converted = ECDH.convertKey(bytes, 'prime256v1')
    return Buffer.isBuffer(converted) && converted.equals(bytes)
  } catch {
    return false
  }
})
const subscription = z.strictObject({
  endpoint: z.string().max(2048).refine(allowedEndpoint),
  keys: z.strictObject({ p256dh: publicKey, auth: keyBytes(16) }),
})
const enrollment = z.strictObject({
  intent: z.literal('pair'),
  subscription,
  platform: z.enum(DEVICE_TYPES),
  preference: z.enum(PUSH_CHOICES),
  applicationKey: publicKey,
})
// An edit never carries provider credentials. Only the original pairing can be edited.
export const subscribeInput = z.discriminatedUnion('intent', [
  enrollment,
  z.strictObject({
    intent: z.literal('edit'),
    id: z.uuid(),
    version: z.uuid(),
    preference: z.enum(PUSH_CHOICES),
  }),
])
export type SubscribeInput = z.infer<typeof subscribeInput>
const device = enrollment.omit({ applicationKey: true, intent: true }).extend({
  id: z.uuid(),
  version: z.uuid(),
  owner: z.string().min(1).max(150),
  addedAt: z.iso.datetime(),
  seen: z.array(z.string().min(1)),
  activityFrom: z.iso.datetime(),
  activitySeen: z.array(z.string().min(1)),
  lastPushedAt: z.iso.datetime().nullable(),
  lastFailedAt: z.iso.datetime().nullable(),
})
const registry = z.strictObject({
  origin: z.url(),
  keys: z.strictObject({ publicKey, privateKey: keyBytes(32) }),
  devices: z.array(device).max(DEVICE_LIMIT),
})
export type OwnerDevice = z.infer<typeof device>
export type PushRegistry = z.infer<typeof registry>

export async function readPushRegistry(
  db: AppDb,
  cipher: FieldCipher,
  lock = false,
) {
  const encrypted = await readEncryptedState(db, KEY, lock)
  if (!encrypted) return null
  try {
    return decryptJson(cipher, where, registry, encrypted)
  } catch (error) {
    if (!(error instanceof FieldDecryptionError)) throw error
    logErrorFields('owner_push_unreadable', {})
    return null
  }
}

/** Called inside the setup transaction. Queue behind in-flight writes, including a
 * pairing whose HTTP response timed out before it could acquire the row lock. */
export async function prepareRegistry(
  db: AppDb,
  cipher: FieldCipher,
  origin: string,
  generate: () => SigningKeys,
) {
  const current = await readPushRegistry(db, cipher, true)
  if (current) return current
  const initial = { origin, keys: generate(), devices: [] }
  const valueEnc = encryptJson(cipher, where, registry, initial)
  // Concurrent first visits share the winner's public key. An unreadable key is never replaced.
  await writeEncryptedState(db, KEY, valueEnc, 'insert')
  return readPushRegistry(db, cipher, true)
}

export async function savePushRegistry(
  db: AppDb,
  cipher: FieldCipher,
  next: PushRegistry,
) {
  const valueEnc = encryptJson(cipher, where, registry, next)
  await writeEncryptedState(db, KEY, valueEnc, 'update')
}
