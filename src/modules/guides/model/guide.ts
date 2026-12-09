// A guide's own fields (data model "Guides and media"): the title in both languages, the category, the apartment (or
// shared), before or after check-in, and the order. The English title is required, because the guide's address
// (`/s/<token>/guides/<slug>`) is made from it; the Bulgarian title falls back to the English one.
import { z } from 'zod'
import { ROW_ID_PATTERN } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { GUIDE_CATEGORIES, GUIDE_VISIBILITIES } from './code-lists'
import type { Bilingual } from './blocks'

export const MAX_TITLE_LENGTH = 120
export const MAX_GUIDE_SORT_ORDER = 1_000
export const MAX_SLUG_LENGTH = 60
const SPACE = 0x20
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export type GuideCategory = (typeof GUIDE_CATEGORIES)[number]
export type GuideVisibility = (typeof GUIDE_VISIBILITIES)[number]

const title = z
  .string()
  .max(MAX_TITLE_LENGTH)
  .refine((text) => ![...text].some((c) => c.charCodeAt(0) < SPACE))
  .transform((text) => text.trim())

const rawSchema = z.strictObject({
  title: z.strictObject({ en: title, bg: title }),
  category: z.enum(GUIDE_CATEGORIES),
  apartmentId: z.string().regex(ROW_ID_PATTERN).nullable(),
  visibility: z.enum(GUIDE_VISIBILITIES),
  sortOrder: z.number().int().min(0).max(MAX_GUIDE_SORT_ORDER),
})

/** A guide's fields as the repo stores them. */
export interface GuideInput {
  readonly title: Bilingual
  readonly category: GuideCategory
  readonly apartmentId: string | null
  readonly visibility: GuideVisibility
  readonly sortOrder: number
}

export interface GuideIssue {
  readonly field: string
  readonly message: string
}

export function parseGuideInput(
  value: unknown,
): Result<GuideInput, readonly GuideIssue[]> {
  const parsed = rawSchema.safeParse(value)
  if (!parsed.success) {
    return err(
      parsed.error.issues.map((issue) => ({
        field: String(issue.path[0] ?? 'form'),
        message: 'This value is not valid.',
      })),
    )
  }
  if (parsed.data.title.en === '')
    return err([{ field: 'title', message: 'Write the English title.' }])
  return ok(parsed.data)
}

/** The address part made from the English title: lower-case ASCII words joined by dashes, or `guide`. */
export function slugFromTitle(english: string): string {
  const words = english
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const cut = words.slice(0, MAX_SLUG_LENGTH).replace(/-+$/, '')
  return cut === '' ? 'guide' : cut
}

/** `base`, or `base-2`, `base-3`… when it is taken by another guide. */
export function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base
  let number = 2
  while (taken.has(`${base}-${number}`)) number += 1
  return `${base}-${number}`
}
