// The server functions of the alerts page (see alerts-work.ts). Acknowledge and resolve change data, so they are POSTs.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import {
  acknowledgeFromAdmin,
  loadAlertsView,
  resolveFromAdmin,
} from './alerts-work'

const MAX_ID_LENGTH = 64

export const getAlertsView = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .validator(z.object({ page: z.number().int().positive() }).optional())
  .handler(({ data }) => {
    const services = getServices()
    return loadAlertsView(services, services.now(), data?.page)
  })

export const acknowledgeAlertFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ alertId: z.string().max(MAX_ID_LENGTH) }))
  .handler(({ data }) => acknowledgeFromAdmin(getServices(), data.alertId))

export const resolveAlertFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ alertId: z.string().max(MAX_ID_LENGTH) }))
  .handler(({ data }) => resolveFromAdmin(getServices(), data.alertId))
