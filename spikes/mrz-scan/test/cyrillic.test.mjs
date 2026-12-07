import { test } from 'node:test'
import assert from 'node:assert/strict'
import { suggestCyrillic, transliterateBg } from '../src/cyrillic.js'

test('transliterateBg follows the national table used in Bulgarian documents', () => {
  const cases = {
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
  for (const [cyrillic, latin] of Object.entries(cases)) assert.equal(transliterateBg(cyrillic), latin, cyrillic)
})

test('transliterateBg writes a word-final ИЯ as IA, elsewhere И and Я apart', () => {
  assert.equal(transliterateBg('ЮЛИЯ'), 'YULIA')
  assert.equal(transliterateBg('БЪЛГАРИЯ'), 'BALGARIA')
  assert.equal(transliterateBg('ИЯНА'), 'IYANA')
  assert.equal(transliterateBg('МАРИЯ-ЕЛЕНА'), 'MARIA-ELENA')
})

test('transliterateBg upper-cases first and keeps characters that are not Cyrillic letters', () => {
  assert.equal(transliterateBg('Иванова'), 'IVANOVA')
  assert.equal(transliterateBg('ИВАНОВА-ПЕТРОВА'), 'IVANOVA-PETROVA')
  assert.equal(transliterateBg(''), '')
})

test('suggestCyrillic reverses the table, reading digraphs before single letters', () => {
  const cases = {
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
  for (const [latin, cyrillic] of Object.entries(cases)) assert.equal(suggestCyrillic(latin), cyrillic, latin)
})

test('suggestCyrillic gives a spelling that transliterates back to the same Latin name', () => {
  for (const latin of ['IVANOVA', 'SLAVINA', 'GEORGIEVA', 'MARITSA', 'RADNEVA', 'HRISTOV', 'TSVETANKA', 'YANKO', 'BOZHIDAR', 'DENEV', 'MARIA ELENA']) {
    assert.equal(transliterateBg(suggestCyrillic(latin)), latin, latin)
  }
})
