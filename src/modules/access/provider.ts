// The AccessProvider port (architecture section 5): the only way the app talks to a keypad. SwitchBot now;
// lockbox and instructions need no API. Adapters never throw across this seam; they return a Result. Methods are
// written as function properties (lint rule method-signature-style); otherwise as in architecture section 5.
import type { Result } from '#/shared/result'

/** A keypad's id at the provider (SwitchBot `deviceId`), copied to `access_point.provider_device_id`. */
export type DeviceId = string

/** A SwitchBot device id: the device's MAC address, 12 upper-case hex digits. */
export const DEVICE_ID_PATTERN = /^[0-9A-F]{12}$/

/**
 * One code from a keypad's key list. `id` is the provider's key id, needed for a delete (SwitchBot sends an
 * integer; the adapter turns it into a string). `pin` is null when the listed PIN could not be decrypted.
 */
export interface ProviderCode {
  readonly id: string
  readonly name: string
  readonly status: 'normal' | 'expired'
  readonly pin: string | null
}

export const PROVIDER_ERROR_KINDS = [
  'hub_offline',
  'device_offline',
  'device_not_found',
  'unauthorized',
  'rate_limited',
  'network',
  'unknown',
] as const

export type ProviderErrorKind = (typeof PROVIDER_ERROR_KINDS)[number]

/** `detail` is for logs only: never a PIN (the adapter redacts request bodies). */
export interface ProviderError {
  readonly kind: ProviderErrorKind
  readonly detail: string
}

/** What `createCode` sends. The window is already clamped by the model (see model/timing.ts). */
export interface ProviderCodeRequest {
  readonly name: string
  readonly pin: string
  readonly startsAt: Date
  readonly endsAt: Date
}

export interface AccessProvider {
  /** Every keypad's key list in one call (SwitchBot: one GET /v1.1/devices). */
  readonly listCodes: () => Promise<
    Result<ReadonlyMap<DeviceId, readonly ProviderCode[]>, ProviderError>
  >
  /** Asynchronous at SwitchBot: success means "sent", not "on the keypad". Only the key list confirms. */
  readonly createCode: (
    device: DeviceId,
    code: ProviderCodeRequest,
  ) => Promise<Result<void, ProviderError>>
  /** Best effort: SwitchBot can report success and keep the code (decision 66). */
  readonly deleteCode: (
    device: DeviceId,
    providerCodeId: string,
  ) => Promise<Result<void, ProviderError>>
  /** For the daily battery check; null when the device does not report one. */
  readonly getBattery: (
    device: DeviceId,
  ) => Promise<Result<number | null, ProviderError>>
}
