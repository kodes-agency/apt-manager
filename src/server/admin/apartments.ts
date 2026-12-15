// The server functions of the apartments' ЕСТИ and guest Wi-Fi fields on the settings page (see apartments-work.ts). Saving is a POST.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import {
  loadApartmentEstiView,
  loadApartmentWifi,
  previewApartmentWifi,
  saveApartmentEsti,
  saveApartmentWifi,
} from './apartments-work'

const MAX_ID_LENGTH = 64
const MAX_VALUE_LENGTH = 100
const formValue = z.string().max(MAX_VALUE_LENGTH)

export const getApartmentEstiView = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(() => loadApartmentEstiView(getServices()))

export const saveApartmentEstiFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    z.object({
      apartmentId: z.string().max(MAX_ID_LENGTH),
      values: z.object({
        estiPlaceUin: formValue,
        floor: formValue,
        estiAvgNightPrice: formValue,
      }),
    }),
  )
  .handler(({ data }) =>
    saveApartmentEsti(getServices(), data.apartmentId, data.values),
  )

export const getApartmentWifiFn = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(() => loadApartmentWifi(getServices()))

export const previewApartmentWifiFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    z.strictObject({ apartmentId: z.string().min(1).max(MAX_ID_LENGTH) }),
  )
  .handler(({ data }) => previewApartmentWifi(getServices(), data.apartmentId))

export const saveApartmentWifiFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    z.strictObject({
      apartmentId: z.string().max(MAX_ID_LENGTH),
      wifi: z
        .strictObject({
          network: z.string().max(256),
          password: z.string().max(256),
        })
        .nullable(),
    }),
  )
  .handler(({ data }) =>
    saveApartmentWifi(getServices(), data.apartmentId, data.wifi),
  )
