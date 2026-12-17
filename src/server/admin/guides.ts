// The server functions of the guidebook editor (see guides-work.ts). Each runs adminAuth and checks its input; every
// change is a POST. Block and guide values are checked in full by the guides module; the validators here only bound
// their size and shape.
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getServices } from '#/container'
import { adminAuth } from '#/platform/auth/admin-auth'
import {
  loadGuideEditor,
  loadGuidesList,
  removeBlock,
  removeGuide,
  saveBlock,
  saveGuide,
  setGuidePublished,
  shiftBlock,
} from './guides-work'

const MAX_ID_LENGTH = 64
const MAX_TEXT = 5_000
const MAX_LIST = 40

const id = z.string().min(1).max(MAX_ID_LENGTH)
const isoTime = z.string().max(40)
const bilingual = z.object({
  en: z.string().max(MAX_TEXT),
  bg: z.string().max(MAX_TEXT),
})

const guideValues = z.object({
  title: bilingual,
  category: z.string().max(40),
  apartmentId: id.nullable(),
  visibility: z.string().max(40),
  sortOrder: z.number(),
})

// The block's shape is checked by its type's schema in the guides module; this bounds the size only.
const blockValue = z.object({
  type: z.string().max(40),
  content: z.object({
    address: bilingual.optional(),
    entrance: bilingual.optional(),
    pin: z.string().max(MAX_TEXT).optional(),
    parkingPin: z.string().max(MAX_TEXT).optional(),
    car: bilingual.optional(),
    taxi: bilingual.optional(),
    transit: bilingual.optional(),
    airport: bilingual.optional(),
    body: bilingual.optional(),
    caption: bilingual.optional(),
    mediaId: id.optional(),
    steps: z
      .array(z.object({ text: bilingual, mediaId: id.nullable().optional() }))
      .max(MAX_LIST)
      .optional(),
    items: z.array(bilingual).max(MAX_LIST).optional(),
    label: bilingual.optional(),
    value: z.string().max(MAX_TEXT).optional(),
    url: z.string().max(MAX_TEXT).optional(),
  }),
})

export const getGuidesList = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .handler(() => loadGuidesList(getServices()))

export const getGuideEditor = createServerFn({ method: 'GET' })
  .middleware([adminAuth])
  .validator(z.object({ guideId: id }))
  .handler(({ data }) => loadGuideEditor(getServices(), data.guideId))

export const saveGuideFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    z.object({
      guideId: id.nullable(),
      values: guideValues,
      // The guide's updatedAt as the page loaded it. Optional: a page from before this check has no field, and its
      // save goes unchecked.
      loadedUpdatedAt: isoTime.optional(),
    }),
  )
  .handler(({ data }) =>
    saveGuide(getServices(), data.guideId, data.values, data.loadedUpdatedAt),
  )

export const publishGuideFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ guideId: id, published: z.boolean() }))
  .handler(({ data }) =>
    setGuidePublished(getServices(), data.guideId, data.published),
  )

export const deleteGuideFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ guideId: id }))
  .handler(({ data }) => removeGuide(getServices(), data.guideId))

export const saveBlockFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    z.object({
      guideId: id,
      blockId: id.nullable(),
      block: blockValue,
      // The block's updatedAt as the page loaded it. Optional: a page from before this check has no field, and its
      // save goes unchecked.
      loadedUpdatedAt: isoTime.optional(),
    }),
  )
  .handler(({ data }) =>
    saveBlock(
      getServices(),
      data.guideId,
      data.blockId,
      data.block,
      data.loadedUpdatedAt,
    ),
  )

export const deleteBlockFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(z.object({ guideId: id, blockId: id }))
  .handler(({ data }) => removeBlock(getServices(), data.guideId, data.blockId))

export const moveBlockFn = createServerFn({ method: 'POST' })
  .middleware([adminAuth])
  .validator(
    z.object({ guideId: id, blockId: id, direction: z.enum(['up', 'down']) }),
  )
  .handler(({ data }) =>
    shiftBlock(getServices(), data.guideId, data.blockId, data.direction),
  )
