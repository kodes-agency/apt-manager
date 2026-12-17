// The block editor's form values and the block the server checks: one step or item per line, line n in Bulgarian
// translating line n in English, and the server's field names mapped back to the form's.
import { describe, expect, test } from 'vitest'
import {
  blockFromForm,
  blockSummary,
  formIssues,
  formValuesOf,
  stepDraftsOf,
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
  test('directions keep both pins, notes and translation gaps when edited', () => {
    const route = {
      type: 'arrival',
      content: {
        address: { en: 'Example street', bg: 'Примерна улица' },
        entrance: { en: 'Side entrance', bg: '' },
        pin: '-1,2',
        parkingPin: '3,-4',
        car: { en: 'Park here.\nTake the path.', bg: '' },
        taxi: { en: '', bg: 'Пред сградата' },
        transit: { en: 'Via metro', bg: '' },
        airport: { en: '', bg: '' },
      },
    } as const
    const door = {
      type: 'door',
      content: { body: { en: '', bg: 'Надясно' } },
    } as const
    for (const block of [route, door]) {
      expect(blockFromForm(block.type, form(formValuesOf(block)))).toEqual(
        block,
      )
    }
    expect(blockSummary(route)).toBe('Example street · Side entrance')
    expect(blockSummary(door)).toBe('Надясно')
    expect(
      formIssues('arrival', { entrance: 'Missing', parkingPin: 'Invalid' }),
    ).toEqual({ entranceEn: 'Missing', parkingPin: 'Invalid' })
  })

  test('a stored block keeps its step boundaries even with only one translation', () => {
    expect(
      stepDraftsOf({
        type: 'steps',
        content: {
          steps: [
            { text: { en: 'A', bg: 'А' } },
            { text: { en: 'B', bg: '' } },
          ],
        },
      }),
    ).toEqual([
      { key: 0, text: { en: 'A', bg: 'А' } },
      { key: 1, text: { en: 'B', bg: '' } },
    ])
  })

  test('an uploaded photo stays with its step and translations when moved, and never needs a filename', () => {
    const mediaId = crypto.randomUUID()
    const first = { text: { en: 'Look up\nThen turn', bg: '' }, mediaId }
    const second = { text: { en: '', bg: 'Кафе' } }
    const steps = stepDraftsOf({
      type: 'steps',
      content: { steps: [first, second] },
    })
    expect(
      blockFromForm('steps', form({}), steps.reverse()).content.steps,
    ).toEqual([second, first])
    const block = {
      type: 'photo' as const,
      content: { mediaId, caption: { en: 'Coffee', bg: 'Кафе' } },
    }
    expect(blockFromForm('photo', form(formValuesOf(block)))).toEqual(block)
    expect(blockSummary(block)).toBe('Coffee')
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
