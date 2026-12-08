// Zod schemas for SwitchBot replies and the mapping of every failure to a ProviderError. `detail` is always one of the
// fixed phrases below, never the vendor's `message`, a body, a PIN or a credential.
import { z } from 'zod'
import type { ProviderError, ProviderErrorKind } from '#/modules/access'
import type { HttpFailure } from '#/platform/http'

export const STATUS_SUCCESS = 100

/** Every v1.1 reply: `{ statusCode, body, message }`. A non-100 statusCode comes with HTTP 200. */
export const envelopeSchema = z.object({
  statusCode: z.number().int(),
  body: z.unknown().optional(),
})

const keySchema = z.object({
  // keyList ids are documented as Integer; a digit string is accepted too (the docs disagree with themselves).
  id: z.union([z.number().int().nonnegative(), z.string().regex(/^[0-9]+$/)]),
  name: z.string(),
  status: z.enum(['normal', 'expired']),
  password: z.string().nullish(),
  iv: z.string().nullish(),
})

const deviceSchema = z.object({
  deviceId: z.string().min(1),
  deviceType: z.string().nullish(),
  keyList: z.array(keySchema).nullish(),
})

/** The list itself must be a list; each device and each key is then checked on its own (see `readDevices`). */
export const deviceListBodySchema = z.object({
  deviceList: z.array(z.unknown()),
})

const rawDeviceSchema = deviceSchema.extend({
  keyList: z.array(z.unknown()).nullish(),
})

export type ListedDevice = z.infer<typeof deviceSchema>
export type ListedKey = z.infer<typeof keySchema>

export interface ReadDevices {
  readonly devices: ReadonlyArray<ListedDevice>
  readonly skippedDevices: number
  readonly skippedKeys: number
}

/**
 * One entry SwitchBot sends in a shape we do not know (a status other than the documented `normal`/`expired`, no name
 * or id) must not blind every keypad: the entry is skipped and counted, the rest is kept. An unknown status is never
 * guessed as `normal`, which would claim a code is live on the keypad. A skipped entry of ours looks like a missing
 * code to the flow, which is why the caller logs the counts.
 */
export function readDevices(list: ReadonlyArray<unknown>): ReadDevices {
  let skippedDevices = 0
  let skippedKeys = 0
  const devices = list.flatMap((entry): ListedDevice[] => {
    const raw = rawDeviceSchema.safeParse(entry)
    if (!raw.success) {
      skippedDevices += 1
      return []
    }
    const keys = (raw.data.keyList ?? []).flatMap((key): ListedKey[] => {
      const parsed = keySchema.safeParse(key)
      if (!parsed.success) skippedKeys += 1
      return parsed.success ? [parsed.data] : []
    })
    const keyList = raw.data.keyList ? keys : raw.data.keyList
    return [{ ...raw.data, keyList }]
  })
  return { devices, skippedDevices, skippedKeys }
}

export const statusBodySchema = z.object({ battery: z.unknown().optional() })

const fail = (kind: ProviderErrorKind, detail: string): ProviderError => ({
  kind,
  detail,
})

export const UNREADABLE_REPLY = fail('unknown', 'switchbot reply not readable')

const STATUS_CODE_ERRORS: ReadonlyMap<number, ProviderError> = new Map([
  [151, fail('unknown', 'switchbot device type error')],
  [152, fail('device_not_found', 'switchbot device not found')],
  [160, fail('unknown', 'switchbot command not supported')],
  [161, fail('device_offline', 'switchbot device offline')],
  [171, fail('hub_offline', 'switchbot hub offline')],
  [190, fail('unknown', 'switchbot device internal error')],
])

/** A non-100 `statusCode` from the JSON body (README "Error codes"). */
export function fromStatusCode(statusCode: number): ProviderError {
  return (
    STATUS_CODE_ERRORS.get(statusCode) ??
    fail('unknown', 'switchbot refused the request')
  )
}

const HTTP_UNAUTHORIZED = 401
const HTTP_FORBIDDEN = 403
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_SERVER_ERROR = 500

/**
 * A transport failure or a non-2xx HTTP status. SwitchBot also answers 401 once the 10,000 calls a day are used up
 * (README "Request limit"); the flow tells the two apart with the call counter (architecture 7.3 step 5).
 */
export function fromHttpFailure(failure: HttpFailure): ProviderError {
  if (failure.kind === 'timeout') return fail('network', 'switchbot timed out')
  if (failure.kind === 'network') {
    return fail('network', 'switchbot not reachable')
  }
  if (failure.kind === 'bad_body') return UNREADABLE_REPLY
  const { status } = failure
  if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
    return fail('unauthorized', 'switchbot refused the credentials')
  }
  if (status === HTTP_TOO_MANY_REQUESTS) {
    return fail('rate_limited', 'switchbot rate limit')
  }
  if (status >= HTTP_SERVER_ERROR) {
    return fail('unknown', 'switchbot server error')
  }
  return fail('unknown', 'switchbot rejected the request')
}
