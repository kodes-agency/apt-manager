// The guide blocks (spec 3.5, decision 46), one strict schema per type. Every text holds both languages; one may be
// empty and then falls back to the other on the guest page. Texts are plain: they are shown as text, never as HTML,
// so markup typed into them shows as typed. Lengths are capped, and NUL is refused (Postgres jsonb cannot store it).
// `video` stays in the database check, but nothing here parses it: it comes with the media module, as does a step's
// photo (the `mediaId` slot exists and must stay empty for now).
import { z } from 'zod'
import { ROW_ID_PATTERN } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { checkLinkUrl } from './link-safety'

export const EDITABLE_BLOCK_TYPES = [
  'text',
  'steps',
  'checklist',
  'info_card',
  'link_button',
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
const stepsContent = z.strictObject({
  steps: z
    .array(
      z.strictObject({
        text: bilingual(MAX_STEP_LENGTH),
        // The step's photo, a media row id: set by the media module later, never by this editor.
        mediaId: z.string().regex(ROW_ID_PATTERN).nullable().optional(),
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

const blockSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), content: textContent }),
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

function hasPhoto(block: GuideBlockContent): boolean {
  return (
    block.type === 'steps' &&
    block.content.steps.some((step) => step.mediaId != null)
  )
}

/** Checks a block the owner saves. A step photo is refused until photos can be uploaded. */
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
  if (hasPhoto(parsed.data))
    return err([{ field: 'steps', message: 'Photos come later.' }])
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
