// The guide blocks the editor saves: one schema per type, both languages, plain text only, capped lengths.
import { describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import {
  EDITABLE_BLOCK_TYPES,
  MAX_CHECKLIST_ITEMS,
  MAX_STEPS,
  MAX_TEXT_LENGTH,
  parseBlockInput,
  readStoredBlock,
} from './blocks'

const both = (en: string, bg = '') => ({ en, bg })

describe('parseBlockInput', () => {
  test('the editor offers every type but video', () => {
    expect(EDITABLE_BLOCK_TYPES).toEqual([
      'text',
      'steps',
      'checklist',
      'info_card',
      'link_button',
    ])
  })

  test('a text block keeps its paragraphs as plain text, trimmed', () => {
    const parsed = parseBlockInput({
      type: 'text',
      content: { body: both('  First.\n\nSecond <b>bold</b>.  ', 'Първо.') },
    })
    expect(parsed).toEqual({
      ok: true,
      value: {
        type: 'text',
        content: { body: both('First.\n\nSecond <b>bold</b>.', 'Първо.') },
      },
    })
  })

  test('one language is enough; the other falls back', () => {
    expect(
      parseBlockInput({ type: 'text', content: { body: both('', 'Само') } }).ok,
    ).toBe(true)
  })

  test('a text with neither language is refused', () => {
    const parsed = parseBlockInput({
      type: 'text',
      content: { body: both('  ', '') },
    })
    expect(parsed.ok).toBe(false)
  })

  test('steps carry text and an empty photo slot', () => {
    const parsed = parseBlockInput({
      type: 'steps',
      content: {
        steps: [{ text: both('Open the gate') }, { text: both('Go up') }],
      },
    })
    expect(parsed.ok).toBe(true)
  })

  test('a step with a photo is refused until the media module exists', () => {
    const parsed = parseBlockInput({
      type: 'steps',
      content: { steps: [{ text: both('Gate'), mediaId: newId() }] },
    })
    expect(parsed.ok).toBe(false)
  })

  test('steps and checklist items are capped', () => {
    const steps = Array.from({ length: MAX_STEPS + 1 }, () => ({
      text: both('x'),
    }))
    const items = Array.from({ length: MAX_CHECKLIST_ITEMS + 1 }, () =>
      both('x'),
    )
    expect(parseBlockInput({ type: 'steps', content: { steps } }).ok).toBe(
      false,
    )
    expect(parseBlockInput({ type: 'checklist', content: { items } }).ok).toBe(
      false,
    )
    expect(parseBlockInput({ type: 'steps', content: { steps: [] } }).ok).toBe(
      false,
    )
  })

  test('a long text is refused', () => {
    const parsed = parseBlockInput({
      type: 'text',
      content: { body: both('a'.repeat(MAX_TEXT_LENGTH + 1)) },
    })
    expect(parsed.ok).toBe(false)
  })

  test('an info card has a label in both languages and one value', () => {
    const parsed = parseBlockInput({
      type: 'info_card',
      content: {
        label: both('Wi-Fi password', 'Парола за Wi-Fi'),
        value: 'expo-2026',
      },
    })
    expect(parsed.ok).toBe(true)
    expect(
      parseBlockInput({
        type: 'info_card',
        content: { label: both('Wi-Fi'), value: '   ' },
      }).ok,
    ).toBe(false)
  })

  test('a link button takes only a safe address', () => {
    const good = parseBlockInput({
      type: 'link_button',
      content: {
        label: both('Open in Maps'),
        url: 'https://maps.app.goo.gl/x',
      },
    })
    expect(good.ok).toBe(true)
    const bad = parseBlockInput({
      type: 'link_button',
      content: { label: both('Click'), url: 'javascript:alert(1)' },
    })
    expect(bad).toEqual({
      ok: false,
      error: [{ field: 'url', message: expect.stringContaining('https') }],
    })
  })

  test.each([
    ['a video block', { type: 'video', content: {} }],
    ['an unknown type', { type: 'html', content: { body: '<p>x</p>' } }],
    [
      'an extra key',
      { type: 'text', content: { body: both('x'), html: '<p>' } },
    ],
    ['a NUL character', { type: 'text', content: { body: both('a\u0000b') } }],
    ['not an object', 'text'],
  ])('refuses %s', (_label, value) => {
    expect(parseBlockInput(value).ok).toBe(false)
  })
})

describe('readStoredBlock', () => {
  test('reads a stored block back', () => {
    expect(
      readStoredBlock('checklist', { items: [both('Keys on the table')] }),
    ).toEqual({
      type: 'checklist',
      content: { items: [both('Keys on the table')] },
    })
  })

  test('a video or a broken row reads as null', () => {
    expect(readStoredBlock('video', { mediaId: newId() })).toBeNull()
    expect(
      readStoredBlock('link_button', { label: both('x'), url: 'javascript:x' }),
    ).toBeNull()
  })
})
