// The per-apartment settings. The owner read never returns a plaintext Wi-Fi password.
// The flows record only names of changed fields in the audit row.
import { QRCodeSVG } from 'qrcode.react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  updateApartmentEstiByOwner,
  updateApartmentWifiByOwner,
} from '#/flows/settings-owner-actions'
import type { AppServices } from '#/flows/services'
import {
  getApartmentWifiForPreview,
  listApartments,
  listApartmentWifi,
} from '#/modules/stays/index.server'
import type { WifiView } from '#/modules/stays/index.server'
import { WIFI_QR_OPTIONS, wifiQr } from '#/shared/wifi-qr'
import type { WifiQrImage } from '#/shared/wifi-qr'

export interface ApartmentEstiView {
  readonly id: string
  readonly code: string
  readonly estiPlaceUin: string | null
  readonly floor: number | null
  /** Euro with two decimals ("120.00"), or null. */
  readonly estiAvgNightPrice: string | null
}

export async function loadApartmentEstiView(
  services: AppServices,
): Promise<readonly ApartmentEstiView[]> {
  const apartments = await listApartments(services.db)
  return apartments.map((a) => ({
    id: a.id,
    code: a.code,
    estiPlaceUin: a.estiPlaceUin,
    floor: a.floor,
    estiAvgNightPrice: a.estiAvgNightPrice,
  }))
}

export type SaveApartmentEstiOutcome =
  | { readonly ok: true; readonly changed: number }
  | {
      readonly ok: false
      readonly kind: 'invalid' | 'not_found'
      /** Field name to message; empty unless the values were invalid. */
      readonly issues: Readonly<Record<string, string>>
    }

export async function saveApartmentEsti(
  services: AppServices,
  apartmentId: string,
  values: unknown,
): Promise<SaveApartmentEstiOutcome> {
  const result = await updateApartmentEstiByOwner(apartmentId, values, {
    db: services.db,
  })
  if (result.ok) return { ok: true, changed: result.value.changed }
  return result.error.kind === 'invalid'
    ? { ok: false, kind: 'invalid', issues: { ...result.error.issues } }
    : { ok: false, kind: 'not_found', issues: {} }
}

export type ApartmentWifiView = WifiView
export async function loadApartmentWifi(
  services: AppServices,
): Promise<readonly ApartmentWifiView[]> {
  return listApartmentWifi(services.db, services.cipher)
}

/** The image encodes the password. Only return it on an explicit owner request, never in the settings loader. */
export async function previewApartmentWifi(
  services: AppServices,
  apartmentId: string,
): Promise<WifiQrImage | null> {
  const wifi = await getApartmentWifiForPreview(
    services.db,
    services.cipher,
    apartmentId,
  )
  if (!wifi) return null
  const svg = renderToStaticMarkup(
    createElement(QRCodeSVG, {
      ...WIFI_QR_OPTIONS,
      xmlns: 'http://www.w3.org/2000/svg',
      value: wifiQr(wifi),
    }),
  )
  return {
    network: wifi.network,
    image: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
  }
}

export async function saveApartmentWifi(
  services: AppServices,
  apartmentId: string,
  value: unknown,
) {
  const result = await updateApartmentWifiByOwner(apartmentId, value, services)
  return result.ok
    ? ({ ok: true, changed: result.value } as const)
    : ({ ok: false, kind: result.error } as const)
}
