// A guide text in the page's language, with the other language when that one is empty (spec 3.5).
import { describe, expect, test } from 'vitest'
import { catalogueProblems } from '#/ui'
import { guideMessages } from './guide-messages'
import { localText, paragraphsOf } from './local-text'

describe('localText', () => {
  test('the page language when it is written', () => {
    expect(localText({ en: 'Wi-Fi', bg: 'Безжична мрежа' }, 'bg')).toEqual({
      text: 'Безжична мрежа',
      lang: 'bg',
    })
  })

  test('falls back to English when Bulgarian is empty, and says so in lang', () => {
    expect(localText({ en: 'Wi-Fi', bg: '' }, 'bg')).toEqual({
      text: 'Wi-Fi',
      lang: 'en',
    })
  })

  test('falls back to Bulgarian when English is empty', () => {
    expect(localText({ en: '  ', bg: 'Само' }, 'en')).toEqual({
      text: 'Само',
      lang: 'bg',
    })
  })
})

describe('paragraphsOf', () => {
  test('a blank line starts a new paragraph; single line breaks stay inside one', () => {
    expect(paragraphsOf('One\nstill one\n\n\nTwo\n  \nThree')).toEqual([
      'One\nstill one',
      'Two',
      'Three',
    ])
    expect(paragraphsOf('')).toEqual([])
  })
})

test('the guide catalogue has every message in both languages', () => {
  expect(catalogueProblems(guideMessages)).toEqual([])
})
