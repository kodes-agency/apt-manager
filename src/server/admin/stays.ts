// The server functions of the stays list and the stay page (see stays-work.ts). Every one runs adminAuth. The
// register and the code message are POSTs: the register writes an audit row, and both hand out data (ID fields, PINs)
// that must never sit in a cacheable GET answer.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import { listApartments } from '#/modules/stays/index.server'
import { listGuestActivity } from '#/flows/list-upcoming-stays'
import { sofiaDateOf } from '#/shared/sofia-time'
import {
  loadCodeMessageFor,
  loadGuestRegister,
  loadStayPage,
  loadStaysList,
  loadWebhookSummary,
} from './stays-work'

const MAX_ID_LENGTH = 64
const stayInput = z.object({ stayId: z.string().min(1).max(MAX_ID_LENGTH) })

export const getGuestActivity = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(async () => {
    const services = getServices()
    const now = services.now()
    return {
      today: sofiaDateOf(now),
      events: await listGuestActivity(services.db, now, 7),
    }
  })

/**
 * The owner's email and the phase 0 webhook count, shown small under the list. Keeps its name: the e2e auth checks
 * call it by its build id (test/support/server-global-setup.ts).
 */
export const getAdminOverview = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(async ({ context }) => {
    const webhooks = await loadWebhookSummary(getServices())
    return {
      ownerEmail: context.owner.email,
      webhookEvents: webhooks.events,
      lastWebhookAt: webhooks.lastAt,
    }
  })

export const getStaysList = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .validator(
    z.object({
      show: z.enum(['current', 'past']),
      page: z.int().positive().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const services = getServices()
    const [list, apartments] = await Promise.all([
      loadStaysList(services, data.show, data.page),
      listApartments(services.db),
    ])
    return { ...list, apartmentCodes: apartments.map((a) => a.code).sort() }
  })

export const getStayPage = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .validator(stayInput)
  .handler(({ data }) => loadStayPage(getServices(), data.stayId))

/** Every ID field of the stay's guests, the date of issue included. Audited on every call. */
export const viewStayRegister = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput)
  .handler(({ data }) => loadGuestRegister(getServices(), data.stayId))

/** The ready chat message with the stay's working door codes (holds PINs). */
export const getStayCodeMessage = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput)
  .handler(({ data }) => loadCodeMessageFor(getServices(), data.stayId))
