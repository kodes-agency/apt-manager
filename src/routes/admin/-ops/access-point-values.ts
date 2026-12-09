// Reads the access point form into the values the save call takes. Pure: the form data and the chosen way in come in.
import type { Point } from './access-point-labels'

export function readAccessPointValues(data: FormData, method: Point['method']) {
  const text = (name: string): string => String(data.get(name) ?? '').trim()
  const code = text('staticCode')
  return {
    apartmentId: text('apartmentId') === '' ? null : text('apartmentId'),
    name: text('name'),
    nameBg: text('nameBg'),
    kind: text('kind'),
    method,
    providerDeviceId:
      method === 'provider_code'
        ? text('providerDeviceId').toUpperCase()
        : null,
    ...(method === 'static_code' && code !== '' ? { staticCode: code } : {}),
    instructions: {
      en: String(data.get('instructionsEn') ?? ''),
      bg: String(data.get('instructionsBg') ?? ''),
    },
    role: text('role'),
    showFrom: text('showFrom'),
    active: data.has('active'),
    sortOrder: Number(text('sortOrder')),
    guideId: text('guideId') === '' ? null : text('guideId'),
  }
}
