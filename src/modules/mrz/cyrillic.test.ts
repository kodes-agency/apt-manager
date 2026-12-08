import { describe, expect, test } from 'vitest'
import { suggestCyrillic, transliterateBg } from './cyrillic'

describe('transliterateBg', () => {
  test('follows the national table used in Bulgarian documents', () => {
    const cases: Record<string, string> = {
      ИВАНОВА: 'IVANOVA',
      СЛАВИНА: 'SLAVINA',
      ГЕОРГИЕВА: 'GEORGIEVA',
      МАРИЦА: 'MARITSA',
      РАДНЕВА: 'RADNEVA',
      ПЕТЪР: 'PETAR',
      ЖИВКО: 'ZHIVKO',
      ЩЕРЕВ: 'SHTEREV',
      ЧАВДАР: 'CHAVDAR',
      ХРИСТО: 'HRISTO',
      ЙОРДАН: 'YORDAN',
      ЯНА: 'YANA',
      ЮРИЙ: 'YURIY',
      ШИШМАН: 'SHISHMAN',
      ЗЛАТКА: 'ZLATKA',
      ФИЛИП: 'FILIP',
      ЖОРЖ: 'ZHORZH',
    }
    for (const [cyrillic, latin] of Object.entries(cases))
      expect(transliterateBg(cyrillic), cyrillic).toBe(latin)
  })
  test('writes a word-final ИЯ as IA, elsewhere И and Я apart', () => {
    expect(transliterateBg('ЮЛИЯ')).toBe('YULIA')
    expect(transliterateBg('БЪЛГАРИЯ')).toBe('BALGARIA')
    expect(transliterateBg('ИЯНА')).toBe('IYANA')
    expect(transliterateBg('МАРИЯ-ЕЛЕНА')).toBe('MARIA-ELENA')
  })
  test('upper-cases first and keeps characters that are not Cyrillic letters', () => {
    expect(transliterateBg('Иванова')).toBe('IVANOVA')
    expect(transliterateBg('ИВАНОВА-ПЕТРОВА')).toBe('IVANOVA-PETROVA')
    expect(transliterateBg('')).toBe('')
  })
})

describe('suggestCyrillic', () => {
  test('reverses the table, reading digraphs before single letters', () => {
    const cases: Record<string, string> = {
      IVANOVA: 'ИВАНОВА',
      MARITSA: 'МАРИЦА',
      SHTEREV: 'ЩЕРЕВ',
      ZHIVKO: 'ЖИВКО',
      CHAVDAR: 'ЧАВДАР',
      SHISHMAN: 'ШИШМАН',
      YULIA: 'ЮЛИЯ',
      YORDAN: 'ЙОРДАН',
      MAYA: 'МАЯ',
      PETAR: 'ПЕТАР',
    }
    for (const [latin, cyrillic] of Object.entries(cases))
      expect(suggestCyrillic(latin), latin).toBe(cyrillic)
  })
  test('gives a spelling that transliterates back to the same Latin name', () => {
    for (const latin of [
      'IVANOVA',
      'SLAVINA',
      'GEORGIEVA',
      'MARITSA',
      'RADNEVA',
      'HRISTOV',
      'TSVETANKA',
      'YANKO',
      'BOZHIDAR',
      'DENEV',
      'MARIA ELENA',
    ]) {
      expect(transliterateBg(suggestCyrillic(latin)), latin).toBe(latin)
    }
  })
  test('handles lower case, empty and missing input', () => {
    expect(suggestCyrillic('ivanova')).toBe('ИВАНОВА')
    expect(suggestCyrillic('')).toBe('')
    expect(suggestCyrillic(null)).toBe('')
  })
})
