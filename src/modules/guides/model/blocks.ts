// The guide blocks (spec 3.5, decision 46), one strict schema per type. Every text holds both languages; one may be
// empty and then falls back to the other on the guest page. Texts are plain: they are shown as text, never as HTML,
// so markup typed into them shows as typed. Lengths are capped, and NUL is refused (Postgres jsonb cannot store it).
// A photo id must also belong to this guide. The repo checks that inside the locked write.
import { z } from 'zod'
import { PHOTO_ID_PATTERN } from '#/modules/media'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { checkLinkUrl } from './link-safety'

export const EDITABLE_BLOCK_TYPES = [
  'text',
  'photo',
  'steps',
  'checklist',
  'info_card',
  'link_button',
  'arrival',
  'door',
] as const
export type EditableBlockType = (typeof EDITABLE_BLOCK_TYPES)[number]

export const MAX_TEXT_LENGTH = 4_000
export const MAX_STEP_LENGTH = 600
export const MAX_ITEM_LENGTH = 300
export const MAX_LABEL_LENGTH = 80
export const MAX_VALUE_LENGTH = 200
export const MAX_STEPS = 20
export const MAX_CHECKLIST_ITEMS = 30

/** A text in both languages; one of them may be empty. */
export interface Bilingual {
  readonly en: string
  readonly bg: string
}

const ONE_LANGUAGE = 'Write it in English or Bulgarian.'

const plain = (max: number) =>
  z
    .string()
    .max(max)
    .refine((text) => !text.includes('\u0000'))
    .transform((text) => text.replace(/\r\n?/g, '\n').trim())

const bilingual = (max: number) =>
  z
    .strictObject({ en: plain(max), bg: plain(max) })
    .refine((text) => text.en !== '' || text.bg !== '', ONE_LANGUAGE)

const LINK_MESSAGE =
  'Use an address that starts with https://, a phone number (tel:+359…) or a map point (geo:42.69,23.32).'

const linkUrl = z
  .string()
  .max(10_000)
  .transform((value, context) => {
    const checked = checkLinkUrl(value)
    if (checked.ok) return checked.value
    context.addIssue({ code: 'custom', message: LINK_MESSAGE })
    return z.NEVER
  })

const textContent = z.strictObject({ body: bilingual(MAX_TEXT_LENGTH) })
const photoId = z.string().regex(PHOTO_ID_PATTERN)
const photoContent = z.strictObject({
  mediaId: photoId,
  caption: z.strictObject({
    en: plain(MAX_STEP_LENGTH),
    bg: plain(MAX_STEP_LENGTH),
  }),
})
const stepsContent = z.strictObject({
  steps: z
    .array(
      z.strictObject({
        text: bilingual(MAX_STEP_LENGTH),
        mediaId: photoId.nullable().optional(),
      }),
    )
    .min(1)
    .max(MAX_STEPS),
})
const checklistContent = z.strictObject({
  items: z.array(bilingual(MAX_ITEM_LENGTH)).min(1).max(MAX_CHECKLIST_ITEMS),
})
const infoCardContent = z.strictObject({
  label: bilingual(MAX_LABEL_LENGTH),
  value: plain(MAX_VALUE_LENGTH).refine((value) => value !== '', {
    message: 'Enter the value.',
  }),
})
const linkButtonContent = z.strictObject({
  label: bilingual(MAX_LABEL_LENGTH),
  url: linkUrl,
})

// Contacts, apartment names and credentials never go into the map links. Accept only
// decimal degrees, including a space after the comma when pasted from a map.
const pin = (optional: boolean) =>
  z
    .string()
    .max(80)
    .trim()
    .transform((value) => value.replace(/ *, */g, ','))
    .refine((value) => {
      if (optional && !value) return true
      if (!/^-?\d{1,3}(?:\.\d{1,15})?,-?\d{1,3}(?:\.\d{1,15})?$/.test(value))
        return false
      const [lat, lng] = value.split(',').map(Number)
      return Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    }, 'Enter latitude, longitude in decimal degrees.')

export const MAX_ROUTE_LENGTH = 1200
const routeNote = z.strictObject({
  en: plain(MAX_ROUTE_LENGTH),
  bg: plain(MAX_ROUTE_LENGTH),
})
const arrivalContent = z.strictObject({
  address: bilingual(MAX_VALUE_LENGTH),
  entrance: bilingual(MAX_LABEL_LENGTH),
  pin: pin(false),
  parkingPin: pin(true),
  car: routeNote,
  taxi: routeNote,
  transit: routeNote,
  airport: routeNote,
})
export type ArrivalDetails = z.output<typeof arrivalContent>

const blockSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('arrival'), content: arrivalContent }),
  z.strictObject({
    type: z.literal('door'),
    content: z.strictObject({ body: bilingual(MAX_STEP_LENGTH) }),
  }),
  z.strictObject({ type: z.literal('text'), content: textContent }),
  z.strictObject({ type: z.literal('photo'), content: photoContent }),
  z.strictObject({ type: z.literal('steps'), content: stepsContent }),
  z.strictObject({ type: z.literal('checklist'), content: checklistContent }),
  z.strictObject({ type: z.literal('info_card'), content: infoCardContent }),
  z.strictObject({
    type: z.literal('link_button'),
    content: linkButtonContent,
  }),
])

/** One block as stored and shown: its type and its content. */
export type GuideBlockContent = z.output<typeof blockSchema>

/** Which form field a problem belongs to (`body`, `steps`, `items`, `label`, `value`, `url`), and what is wrong. */
export interface BlockIssue {
  readonly field: string
  readonly message: string
}

function issueOf(issue: z.core.$ZodIssue): BlockIssue {
  const second = issue.path.at(1)
  const field =
    issue.path.at(0) === 'content' ? String(second ?? 'content') : 'type'
  const message =
    issue.code === 'custom' && issue.message !== ''
      ? issue.message
      : 'This value is not valid.'
  return { field, message }
}

export function blockPhotoIds(block: GuideBlockContent | null): string[] {
  if (block?.type === 'photo') return [block.content.mediaId]
  if (block?.type === 'steps')
    return block.content.steps.flatMap((step) =>
      step.mediaId ? [step.mediaId] : [],
    )
  return []
}

/** Check the shape before the repo validates the actual uploads. */
export function parseBlockInput(
  value: unknown,
): Result<GuideBlockContent, readonly BlockIssue[]> {
  const parsed = blockSchema.safeParse(value)
  if (!parsed.success) {
    const issues = parsed.error.issues.map(issueOf)
    const unique = issues.filter(
      (issue, index) =>
        issues.findIndex((other) => other.field === issue.field) === index,
    )
    return err(unique)
  }
  return ok(parsed.data)
}

/** A stored block, or null for a type this app cannot show yet (video) or content that no longer passes its checks. */
export function readStoredBlock(
  type: string,
  content: unknown,
): GuideBlockContent | null {
  const block = blockSchema.safeParse({ type, content })
  return block.success ? block.data : null
}
