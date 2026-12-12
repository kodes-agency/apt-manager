// The owner's actions on the stay page as POST admin server functions (the work is in the stay-*-work.ts files). Input is checked
// with Zod here and again by the flows; each answers an ActionResult the page shows in plain words.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { afterOwnerChange } from '#/flows/scheduled/run-now'
import type { AppServices } from '#/flows/services'
import type { ActionResult } from './action-result'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import {
  editGuestAction,
  enterGuestAction,
  eraseGuestDataAction,
} from './stay-guest-work'
import {
  markCodeSentByHandAction,
  newDoorCodeAction,
  releaseAccessAction,
  retryCodeAction,
  revokeNowAction,
} from './stay-access-work'
import {
  acknowledgeStayAlertAction,
  resolveStayAlertAction,
} from './stay-alert-work'
import { replaceLinkAction, resendLinkAction } from './stay-link-work'
import {
  clearLeftEarlyAction,
  clearNoShowAction,
  clearTimeOverrideAction,
  markLeftEarlyAction,
  markNoShowAction,
  setTimeOverrideAction,
} from './stay-times-work'

async function changeAccess(
  stayId: string,
  action: (services: AppServices) => Promise<ActionResult>,
) {
  const services = getServices()
  const result = await action(services)
  if (result.ok) afterOwnerChange(services, stayId)
  return result
}

const MAX_ID_LENGTH = 64
const MAX_FIELD_LENGTH = 100
const MAX_IDENTITY_FIELDS = 20
const MAX_NOTE_LENGTH = 2000

const id = z.string().min(1).max(MAX_ID_LENGTH)
const stayInput = z.object({ stayId: id })
const grantInput = stayInput.extend({ grantId: id })
const short = z.string().max(MAX_ID_LENGTH).nullable()

const guestInput = stayInput.extend({
  identity: z
    .record(z.string().max(MAX_ID_LENGTH), z.string().max(MAX_FIELD_LENGTH))
    .refine((card) => Object.keys(card).length <= MAX_IDENTITY_FIELDS),
  arrivalOn: short,
  departureOn: short,
})

// Written out one by one: the Start compiler finds server functions by their own `createServerFn` call.
export const markNoShowFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput)
  .handler(({ data }) =>
    changeAccess(data.stayId, (services) =>
      markNoShowAction(services, data.stayId),
    ),
  )

export const clearNoShowFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput)
  .handler(({ data }) =>
    changeAccess(data.stayId, (services) =>
      clearNoShowAction(services, data.stayId),
    ),
  )

export const clearLeftEarlyFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput)
  .handler(({ data }) =>
    changeAccess(data.stayId, (services) =>
      clearLeftEarlyAction(services, data.stayId),
    ),
  )

export const clearTimeOverrideFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput)
  .handler(({ data }) =>
    changeAccess(data.stayId, (services) =>
      clearTimeOverrideAction(services, data.stayId),
    ),
  )

export const resendLinkFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput)
  .handler(({ data }) => resendLinkAction(getServices(), data.stayId))

export const replaceLinkFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput)
  .handler(({ data }) => replaceLinkAction(getServices(), data.stayId))

export const newDoorCodeFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput)
  .handler(({ data }) =>
    changeAccess(data.stayId, (services) =>
      newDoorCodeAction(services, data.stayId),
    ),
  )

export const markCodeSentByHandFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput)
  .handler(({ data }) => markCodeSentByHandAction(getServices(), data.stayId))

export const markLeftEarlyFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput.extend({ day: z.string().max(MAX_ID_LENGTH) }))
  .handler(({ data }) =>
    changeAccess(data.stayId, (services) =>
      markLeftEarlyAction(services, data.stayId, data.day),
    ),
  )

export const setTimeOverrideFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    stayInput.extend({
      checkInDay: short,
      checkInTime: short,
      checkOutDay: short,
      checkOutTime: short,
    }),
  )
  .handler(({ data }) => {
    const { stayId, ...times } = data
    return changeAccess(stayId, (services) =>
      setTimeOverrideAction(services, stayId, times),
    )
  })

export const releaseAccessFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    stayInput.extend({ note: z.string().max(MAX_NOTE_LENGTH).nullable() }),
  )
  .handler(({ data }) =>
    changeAccess(data.stayId, (services) =>
      releaseAccessAction(services, data.stayId, data.note),
    ),
  )

export const revokeNowFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(grantInput)
  .handler(({ data }) =>
    changeAccess(data.stayId, (services) =>
      revokeNowAction(services, data.stayId, data.grantId),
    ),
  )

export const retryCodeFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(grantInput)
  .handler(({ data }) =>
    changeAccess(data.stayId, (services) =>
      retryCodeAction(services, data.stayId, data.grantId),
    ),
  )

export const enterGuestFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(guestInput.extend({ isLead: z.boolean() }))
  .handler(({ data }) =>
    enterGuestAction(getServices(), data.stayId, data.isLead, {
      identity: data.identity,
      arrivalOn: data.arrivalOn,
      departureOn: data.departureOn,
    }),
  )

export const editGuestFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(guestInput.extend({ guestId: id }))
  .handler(({ data }) =>
    editGuestAction(getServices(), data.stayId, data.guestId, {
      identity: data.identity,
      arrivalOn: data.arrivalOn,
      departureOn: data.departureOn,
    }),
  )

export const eraseGuestDataFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(stayInput.extend({ confirmation: z.string().max(MAX_ID_LENGTH) }))
  .handler(({ data }) =>
    eraseGuestDataAction(getServices(), data.stayId, data.confirmation),
  )

export const acknowledgeStayAlertFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ alertId: id }))
  .handler(({ data }) =>
    acknowledgeStayAlertAction(getServices(), data.alertId),
  )

export const resolveStayAlertFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ alertId: id }))
  .handler(({ data }) => resolveStayAlertAction(getServices(), data.alertId))
