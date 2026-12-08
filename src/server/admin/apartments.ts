// The server functions of the apartments' ЕСТИ fields on the settings page (see apartments-work.ts). Saving is a POST.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import { loadApartmentEstiView, saveApartmentEsti } from './apartments-work'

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
