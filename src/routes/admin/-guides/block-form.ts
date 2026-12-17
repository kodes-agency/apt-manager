// The block editor's form: the field names per block type, the block the server checks (built from the form), the form
// values of a stored block, and the server's field messages placed on the form's fields.
// Only checklists and bulk paste are paired by line. A step owns both translations and its photo.
import type { EditableBlockType, GuideBlockContent } from '#/modules/guides'

/** The form's field names, in order; the first one takes a message that belongs to no field. */
export const BLOCK_FIELDS = {
  arrival: [
    'addressEn',
    'addressBg',
    'entranceEn',
    'entranceBg',
    'pin',
    'parkingPin',
    'carEn',
    'carBg',
    'taxiEn',
    'taxiBg',
    'transitEn',
    'transitBg',
    'airportEn',
    'airportBg',
  ],
  door: ['bodyEn', 'bodyBg'],
  text: ['bodyEn', 'bodyBg'],
  photo: ['mediaId', 'captionEn', 'captionBg'],
  steps: ['stepsEn', 'stepsBg'],
  checklist: ['itemsEn', 'itemsBg'],
  info_card: ['labelEn', 'labelBg', 'value'],
  link_button: ['labelEn', 'labelBg', 'url'],
} as const satisfies Record<EditableBlockType, readonly string[]>

type Read = (name: string) => string

/** The block as the server takes it: its type and content, before the server's checks. */
export interface BlockValue {
  readonly type: EditableBlockType
  readonly content: Record<string, unknown>
}

const linesOf = (text: string): string[] =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())

export function pairedLines(
  en: string,
  bg: string,
): { en: string; bg: string }[] {
  const left = linesOf(en)
  const right = linesOf(bg)
  return Array.from(
    { length: Math.max(left.length, right.length) },
    (_, i) => ({
      en: left[i] ?? '',
      bg: right[i] ?? '',
    }),
  ).filter((pair) => pair.en !== '' || pair.bg !== '')
}

export interface StepDraft {
  readonly key: number
  readonly text: { readonly en: string; readonly bg: string }
  readonly mediaId?: string | null
}
export function stepDraftsOf(block: GuideBlockContent | null): StepDraft[] {
  if (block?.type !== 'steps') return [{ key: 0, text: { en: '', bg: '' } }]
  return block.content.steps.map((step, key) => ({ ...step, key }))
}

export function blockFromForm(
  type: EditableBlockType,
  read: Read,
  steps?: readonly StepDraft[],
): BlockValue {
  const pair = (field: string) => ({
    en: read(field + 'En'),
    bg: read(field + 'Bg'),
  })
  const label = pair('label')
  switch (type) {
    case 'arrival':
      return {
        type,
        content: {
          address: pair('address'),
          entrance: pair('entrance'),
          pin: read('pin'),
          parkingPin: read('parkingPin'),
          car: pair('car'),
          taxi: pair('taxi'),
          transit: pair('transit'),
          airport: pair('airport'),
        },
      }
    case 'door':
    case 'text':
      return {
        type,
        content: { body: { en: read('bodyEn'), bg: read('bodyBg') } },
      }
    case 'photo':
      return {
        type,
        content: {
          mediaId: read('mediaId'),
          caption: { en: read('captionEn'), bg: read('captionBg') },
        },
      }
    case 'steps':
      return {
        type,
        content: {
          steps: steps
            ? steps.map(({ text, mediaId }) =>
                mediaId ? { text, mediaId } : { text },
              )
            : pairedLines(read('stepsEn'), read('stepsBg')).map((text) => ({
                text,
              })),
        },
      }
    case 'checklist':
      return {
        type,
        content: { items: pairedLines(read('itemsEn'), read('itemsBg')) },
      }
    case 'info_card':
      return { type, content: { label, value: read('value') } }
    case 'link_button':
      return { type, content: { label, url: read('url').trim() } }
  }
}

const joined = (
  texts: readonly { readonly en: string; readonly bg: string }[],
) => ({
  en: texts.map((t) => t.en).join('\n'),
  bg: texts.map((t) => t.bg).join('\n'),
})

/** A stored block's values for the form's fields; empty for a new block. */
export function formValuesOf(
  block: GuideBlockContent | null,
): Readonly<Record<string, string>> {
  if (block === null) return {}
  switch (block.type) {
    case 'arrival': {
      const { pin, parkingPin, ...notes } = block.content
      return {
        pin,
        parkingPin,
        ...Object.fromEntries(
          Object.entries(notes).flatMap(([key, note]) => [
            [key + 'En', note.en],
            [key + 'Bg', note.bg],
          ]),
        ),
      }
    }
    case 'door':
    case 'text':
      return { bodyEn: block.content.body.en, bodyBg: block.content.body.bg }
    case 'photo':
      return {
        mediaId: block.content.mediaId,
        captionEn: block.content.caption.en,
        captionBg: block.content.caption.bg,
      }
    case 'steps':
      return {}
    case 'checklist': {
      const lines = joined(block.content.items)
      return { itemsEn: lines.en, itemsBg: lines.bg }
    }
    case 'info_card':
      return {
        labelEn: block.content.label.en,
        labelBg: block.content.label.bg,
        value: block.content.value,
      }
    case 'link_button':
      return {
        labelEn: block.content.label.en,
        labelBg: block.content.label.bg,
        url: block.content.url,
      }
  }
}

const SERVER_FIELDS: Readonly<Partial<Record<string, string>>> = {
  address: 'addressEn',
  entrance: 'entranceEn',
  pin: 'pin',
  parkingPin: 'parkingPin',
  car: 'carEn',
  taxi: 'taxiEn',
  transit: 'transitEn',
  airport: 'airportEn',
  mediaId: 'mediaId',
  caption: 'captionEn',
  body: 'bodyEn',
  steps: 'stepsEn',
  items: 'itemsEn',
  label: 'labelEn',
  value: 'value',
  url: 'url',
}

/** The server's messages (by its field names) on the form's fields; one message per field. */
export function formIssues(
  type: EditableBlockType,
  issues: Readonly<Record<string, string>>,
): Readonly<Partial<Record<string, string>>> {
  const fields: readonly string[] = BLOCK_FIELDS[type]
  const placed: Partial<Record<string, string>> = {}
  for (const [field, message] of Object.entries(issues)) {
    const mapped = SERVER_FIELDS[field]
    const target =
      mapped !== undefined && fields.includes(mapped) ? mapped : fields.at(0)
    if (target !== undefined && !(target in placed)) placed[target] = message
  }
  return placed
}

const SUMMARY_LENGTH = 140

const shorten = (text: string): string =>
  text.length > SUMMARY_LENGTH ? `${text.slice(0, SUMMARY_LENGTH - 1)}…` : text

const either = (text: { readonly en: string; readonly bg: string }) =>
  text.en.trim() === '' ? text.bg : text.en

/** One line about a block for the editor's list: its first words, or what it holds. */
export function blockSummary(block: GuideBlockContent): string {
  switch (block.type) {
    case 'arrival':
      return shorten(
        either(block.content.address) + ' · ' + either(block.content.entrance),
      )
    case 'door':
    case 'text':
      return shorten(either(block.content.body).replace(/\s+/g, ' '))
    case 'photo':
      return shorten(either(block.content.caption) || 'Photo without a caption')
    case 'steps':
      return shorten(
        `${block.content.steps.length} steps: ${block.content.steps.map((s) => either(s.text)).join(' · ')}`,
      )
    case 'checklist':
      return shorten(
        `${block.content.items.length} items: ${block.content.items.map(either).join(' · ')}`,
      )
    case 'info_card':
      return shorten(`${either(block.content.label)}: ${block.content.value}`)
    case 'link_button':
      return shorten(`${either(block.content.label)} → ${block.content.url}`)
  }
}
