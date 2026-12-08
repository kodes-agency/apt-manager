// The block editor's form values and the block the server checks: one step or item per line, line n in Bulgarian
// translating line n in English, and the server's field names mapped back to the form's.
import { describe, expect, test } from 'vitest'
import {
  blockFromForm,
  blockSummary,
  formIssues,
  formValuesOf,
} from './block-form'

const form = (values: Record<string, string>) => (name: string) =>
  values[name] ?? ''

describe('blockFromForm', () => {
  test('a text block keeps both languages as typed', () => {
    expect(
      blockFromForm('text', form({ bodyEn: 'Hello\n\nAgain', bodyBg: '' })),
    ).toEqual({
      type: 'text',
      content: { body: { en: 'Hello\n\nAgain', bg: '' } },
    })
  })

  test('steps pair the lines of both languages and drop lines empty in both', () => {
    expect(
      blockFromForm(
        'steps',
        form({
          stepsEn: 'Open the gate\n\nTake the lift\nFloor 3',
          stepsBg: 'Отворете портата\n\nВземете асансьора',
        }),
      ),
    ).toEqual({
      type: 'steps',
      content: {
        steps: [
          { text: { en: 'Open the gate', bg: 'Отворете портата' } },
          { text: { en: 'Take the lift', bg: 'Вземете асансьора' } },
          { text: { en: 'Floor 3', bg: '' } },
        ],
      },
    })
  })

  test('checklist items, info card and link button', () => {
    expect(
      blockFromForm('checklist', form({ itemsEn: 'Keys\r\nWindows ' })),
    ).toEqual({
      type: 'checklist',
      content: {
        items: [
          { en: 'Keys', bg: '' },
          { en: 'Windows', bg: '' },
        ],
      },
    })
    expect(
      blockFromForm(
        'info_card',
        form({ labelEn: 'Wi-Fi', labelBg: 'Мрежа', value: 'expo' }),
      ),
    ).toEqual({
      type: 'info_card',
      content: { label: { en: 'Wi-Fi', bg: 'Мрежа' }, value: 'expo' },
    })
    expect(
      blockFromForm(
        'link_button',
        form({ labelEn: 'Maps', url: ' https://maps.app.goo.gl/x ' }),
      ),
    ).toEqual({
      type: 'link_button',
      content: {
        label: { en: 'Maps', bg: '' },
        url: 'https://maps.app.goo.gl/x',
      },
    })
  })
})

describe('formValuesOf', () => {
  test('a stored block back into the form, lines joined', () => {
    expect(
      formValuesOf({
        type: 'steps',
        content: {
          steps: [
            { text: { en: 'A', bg: 'А' } },
            { text: { en: 'B', bg: '' } },
          ],
        },
      }),
    ).toEqual({ stepsEn: 'A\nB', stepsBg: 'А\n' })
  })

  test('a new block starts empty', () => {
    expect(formValuesOf(null)).toEqual({})
  })
})

describe('formIssues', () => {
  test("the server's field names land on the form's fields", () => {
    expect(formIssues('link_button', { url: 'Bad', label: 'Missing' })).toEqual(
      { url: 'Bad', labelEn: 'Missing' },
    )
    expect(formIssues('steps', { steps: 'Too many' })).toEqual({
      stepsEn: 'Too many',
    })
    expect(formIssues('text', { content: 'x', type: 'y' })).toEqual({
      bodyEn: 'x',
    })
  })
})

describe('blockSummary', () => {
  test('a line per block, English first, cut when long', () => {
    expect(
      blockSummary({
        type: 'info_card',
        content: { label: { en: '', bg: 'Мрежа' }, value: 'expo' },
      }),
    ).toBe('Мрежа: expo')
    expect(
      blockSummary({
        type: 'steps',
        content: {
          steps: [
            { text: { en: 'Gate', bg: '' } },
            { text: { en: 'Lift', bg: '' } },
          ],
        },
      }),
    ).toBe('2 steps: Gate · Lift')
    const long = blockSummary({
      type: 'text',
      content: { body: { en: 'word '.repeat(60), bg: '' } },
    })
    expect(long.length).toBe(140)
    expect(long.endsWith('…')).toBe(true)
  })
})
