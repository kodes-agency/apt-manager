// The same checks guard the owner preview and the encrypted pair. Keep exact values
// (including edge spaces), and reject lone surrogates that cannot be encoded as UTF-8.
const MAX_SSID_BYTES = 32
const MAX_PASSWORD_LENGTH = 128
const singleLine = (text: string) =>
  text.trim() !== '' && !/[\p{Cc}\p{Cs}]/u.test(text)

export function validWifiNetwork(value: string) {
  return (
    value.length <= MAX_SSID_BYTES &&
    singleLine(value) &&
    new TextEncoder().encode(value).length <= MAX_SSID_BYTES
  )
}

export function validWifiPassword(value: string) {
  return value.length <= MAX_PASSWORD_LENGTH && singleLine(value)
}
