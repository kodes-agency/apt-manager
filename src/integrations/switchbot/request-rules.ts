// Our own sanity checks before a SwitchBot request goes out (not vendor limits, except the PIN length from the keypad
// docs). The adapter applies them before any network call, and the fake keypad applies the same ones, so a flow test
// cannot pass with a code name, PIN or device id the real adapter would refuse.
import type { ProviderCodeRequest } from '#/modules/access'

const DEVICE_ID = /^[A-Za-z0-9-]{1,64}$/
const KEY_ID = /^[0-9]{1,9}$/
const PIN = /^[0-9]{6,12}$/
export const MAX_NAME_LENGTH = 64

export const isValidDeviceId = (device: string): boolean =>
  DEVICE_ID.test(device)

export const isValidKeyId = (providerCodeId: string): boolean =>
  KEY_ID.test(providerCodeId)

export function isValidCodeRequest(code: ProviderCodeRequest): boolean {
  const start = code.startsAt.getTime()
  const end = code.endsAt.getTime()
  return (
    PIN.test(code.pin) &&
    code.name.length > 0 &&
    code.name.length <= MAX_NAME_LENGTH &&
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    end > start
  )
}
