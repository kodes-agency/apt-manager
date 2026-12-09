// The few house rules shown to a guest as a sign with a short title and one line of detail. They sit beside the
// full text, which stays what the guest accepts; both are saved together under one version.
import { z } from 'zod'

/** The fixed set of pictures. The guest pages draw each one (src/ui/rules/RuleSign.tsx). */
export const RULE_SIGNS = [
  'smoking',
  'party',
  'shoes',
  'pets',
  'flame',
  'quiet',
  'guests',
  'rubbish',
  'key',
  'window',
  'clock',
  'info',
] as const
export type RuleSign = (typeof RULE_SIGNS)[number]

/** `forbidden` is drawn struck through ("No smoking inside"); `asked` is drawn plain ("Quiet after 22:00"). */
export const RULE_KINDS = ['forbidden', 'asked'] as const
export type RuleKind = (typeof RULE_KINDS)[number]

// A handful a guest can take in at a glance; the rest belongs in the full text.
export const MAX_RULE_HIGHLIGHTS = 8
export const MAX_RULE_TITLE = 40
export const MAX_RULE_DETAIL = 140

const title = z
  .string()
  .max(MAX_RULE_TITLE)
  .refine((value) => value.trim().length > 0)
/** May be empty: a rule can stand on its title alone. */
const detail = z.string().max(MAX_RULE_DETAIL)

const ruleHighlight = z.strictObject({
  sign: z.enum(RULE_SIGNS),
  kind: z.enum(RULE_KINDS),
  title: z.strictObject({ en: title, bg: title }),
  detail: z.strictObject({ en: detail, bg: detail }),
})
export type RuleHighlight = z.output<typeof ruleHighlight>

export const ruleHighlights = z.array(ruleHighlight).max(MAX_RULE_HIGHLIGHTS)
