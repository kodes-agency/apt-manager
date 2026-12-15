// ZXing's Wi-Fi Network config format. Escape fields independently, including literal
// backslashes, so a semicolon in a network name can never start another field.
export interface WifiDetails {
  readonly network: string
  readonly password: string
}

export interface WifiQrImage {
  readonly network: string
  readonly image: string
}

export const WIFI_QR_OPTIONS = { size: 288, marginSize: 4, level: 'M' } as const

function field(value: string) {
  return value.replace(/[\\;,":]/g, '\\$&')
}

export function wifiQr({ network, password }: WifiDetails) {
  return `WIFI:T:WPA;S:${field(network)};P:${field(password)};;`
}
