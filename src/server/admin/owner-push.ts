// All device operations require the owner. Subscription addresses go only in POST bodies.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import {
  changePushDevice,
  preparePush,
  removePushDevice,
  testPushDevice,
} from '#/flows/owner-push'
import { subscribeInput } from '#/modules/owner-push/index.server'
import { allowedEndpoint } from '#/modules/owner-push'
import { createTestAlertGate } from '#/flows/send-test-alert'

const endpoint = z.string().max(2048).refine(allowedEndpoint)
export const getPushSetup = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.strictObject({ endpoint: endpoint.nullable() }))
  .handler(({ data, context }) =>
    preparePush(context.owner.id, data.endpoint, getServices()),
  )

export const savePushDevice = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(subscribeInput)
  .handler(({ data, context }) =>
    changePushDevice(context.owner.id, data, getServices()),
  )

export const forgetPushDevice = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.strictObject({ id: z.uuid() }))
  .handler(({ data, context }) =>
    removePushDevice(context.owner.id, data.id, getServices()),
  )

const gate = createTestAlertGate()
export const tryPushDevice = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.strictObject({ endpoint }))
  .handler(async ({ data, context }) => {
    const services = getServices()
    const access = gate.tryStart(services.now())
    if (!access.ok) return 'too_soon' as const
    return testPushDevice(context.owner.id, data.endpoint, services)
  })
