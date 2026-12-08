// The server functions of the access points (see access-points-work.ts). Saving and the code reveal are POSTs: the
// reveal puts a secret in the answer, so it is never a cacheable GET.
import { createServerFn } from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import {
  loadAccessPointsView,
  revealCode,
  saveAccessPoint,
} from './access-points-work'

const MAX_ID_LENGTH = 64
const MAX_FIELD_LENGTH = 5_000
const MAX_FIELDS = 20

const formValues = z
  .record(
    z.string().max(MAX_ID_LENGTH),
    z.union([
      z.string().max(MAX_FIELD_LENGTH),
      z.number(),
      z.boolean(),
      z.null(),
      z.object({
        en: z.string().max(MAX_FIELD_LENGTH),
        bg: z.string().max(MAX_FIELD_LENGTH),
      }),
    ]),
  )
  .refine((values) => Object.keys(values).length <= MAX_FIELDS)

export const getAccessPointsView = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(() => loadAccessPointsView(getServices()))

export const saveAccessPointFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    z.object({
      id: z.string().max(MAX_ID_LENGTH).nullable(),
      values: formValues,
    }),
  )
  .handler(({ data }) => saveAccessPoint(getServices(), data.id, data.values))

export const revealStaticCodeFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ id: z.string().max(MAX_ID_LENGTH) }))
  .handler(({ data }) => {
    setResponseHeader('Cache-Control', 'no-store')
    return revealCode(getServices(), data.id)
  })
