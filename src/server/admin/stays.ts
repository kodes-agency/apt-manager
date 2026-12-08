// The server functions of the stays list and the stay page (see stays-work.ts). Every one runs adminAuth. The
// register and the code message are POSTs: the register writes an audit row, and both hand out data (ID fields, PINs)
// that must never sit in a cacheable GET answer.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import {
  loadCodeMessageFor,
  loadGuestRegister,
  loadStayPage,
  loadStaysList,
  loadWebhookSummary,
} from './stays-work'

const MAX_ID_LENGTH = 64
const stayInput = z.object({ stayId: z.string().min(1).max(MAX_ID_LENGTH) })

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
  .validator(z.object({ show: z.enum(['current', 'past']) }))
  .handler(({ data }) => loadStaysList(getServices(), data.show))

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
