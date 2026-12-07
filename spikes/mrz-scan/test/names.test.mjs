import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addSightings, matchNames, mrzNameTokens, nameVerdict, nearMatches, wordsOf } from '../src/names.js'

const SLAVINA = Object.freeze({ last: ['IVANOVA'], given: ['SLAVINA', 'GEORGIEVA'], truncated: false })
// What the Bulgarian model read from the 2024 specimen front (sparse text, 1.5x): Latin lines come out as junk.
const FRONT_2024 = 'РЕПУБЛИКА БЪЛГАРИЯ КЕРОВИС ВЛСАКА ЛИЧНА КАРТА Фамилия ИВАНОВА САКО ИВАНОВА ЗГАММА СЛАВИНА ГЕОРГИЕВА СЕОНСИЕМА'

test('mrzNameTokens splits the primary and secondary identifiers into tokens', () => {
  const tokens = mrzNameTokens({ fields: { lastName: 'IVANOVA PETROVA', firstName: 'SLAVINA GEORGIEVA' }, nameMayBeTruncated: true })
  assert.deepEqual(tokens, { last: ['IVANOVA', 'PETROVA'], given: ['SLAVINA', 'GEORGIEVA'], truncated: true })
  assert.deepEqual(mrzNameTokens({ fields: {}, nameMayBeTruncated: false }), { last: [], given: [], truncated: false })
})

test('wordsOf keeps upper-cased letter runs of two or more letters, in either script', () => {
  assert.deepEqual(wordsOf('Фамилия ИВАНОВА\nSurname IVANOVA 01.08.1995 Ж/F'), ['ФАМИЛИЯ', 'ИВАНОВА', 'SURNAME', 'IVANOVA'])
  assert.deepEqual(wordsOf(''), [])
})

test('matchNames finds the Cyrillic word that transliterates to each MRZ token', () => {
  const matches = matchNames(wordsOf(FRONT_2024), SLAVINA, 'cyrillic')
  assert.deepEqual(matches, [
    { token: 'IVANOVA', spelling: 'ИВАНОВА' },
    { token: 'SLAVINA', spelling: 'СЛАВИНА' },
    { token: 'GEORGIEVA', spelling: 'ГЕОРГИЕВА' },
  ])
})

test('matchNames ignores Latin words when reading Cyrillic and misreads that do not transliterate exactly', () => {
  assert.deepEqual(matchNames(['IVANOVA', 'ИВАНОВ', 'ИВАНОВАА', 'СЛАВИНЯ'], SLAVINA, 'cyrillic'), [])
})

test('matchNames accepts a longer Cyrillic word for the last token only when the MRZ name may be truncated', () => {
  const truncated = { last: ['STOYANOVA'], given: ['ANNA', 'MARGARI'], truncated: true }
  assert.deepEqual(matchNames(['СТОЯНОВА', 'АННА', 'МАРГАРИТОВА'], truncated, 'cyrillic'), [
    { token: 'STOYANOVA', spelling: 'СТОЯНОВА' },
    { token: 'ANNA', spelling: 'АННА' },
    { token: 'MARGARI', spelling: 'МАРГАРИТОВА' },
  ])
  assert.deepEqual(matchNames(['МАРГАРИТОВА'], { ...truncated, truncated: false }, 'cyrillic'), [])
  assert.deepEqual(matchNames(['АННАМАРИЯ'], truncated, 'cyrillic'), [])
})

test('matchNames in Latin tolerates diacritics, the ICAO vowel spellings and one misread letter in long names', () => {
  const tokens = { last: ['MUELLER'], given: ['ERIKA'], truncated: false }
  assert.deepEqual(matchNames(['MÜLLER'], tokens, 'latin'), [{ token: 'MUELLER', spelling: 'MÜLLER' }])
  assert.deepEqual(matchNames(['MULLER'], tokens, 'latin'), [{ token: 'MUELLER', spelling: 'MULLER' }])
  assert.deepEqual(matchNames(['MUSTERMAN'], { last: ['MUSTERMANN'], given: [], truncated: false }, 'latin'), [
    { token: 'MUSTERMANN', spelling: 'MUSTERMAN' },
  ])
  assert.deepEqual(matchNames(['ERICA'], tokens, 'latin'), [])
})

test('addSightings counts, per token and spelling, the frames that read it without changing its input', () => {
  const first = addSightings({}, [{ token: 'IVANOVA', spelling: 'ИВАНОВА' }])
  const second = addSightings(first, [{ token: 'IVANOVA', spelling: 'ИВАНОВА' }, { token: 'SLAVINA', spelling: 'СЛАВИНА' }])
  assert.deepEqual(first, { IVANOVA: { ИВАНОВА: 1 } })
  assert.deepEqual(second, { IVANOVA: { ИВАНОВА: 2 }, SLAVINA: { СЛАВИНА: 1 } })
  assert.ok(Object.isFrozen(second) && Object.isFrozen(second.IVANOVA))
})

test('nameVerdict in Cyrillic is verified once every token is read alike in two frames, and assembles the names', () => {
  const once = addSightings({}, matchNames(wordsOf(FRONT_2024), SLAVINA, 'cyrillic'))
  const partial = nameVerdict(once, SLAVINA, 'cyrillic')
  assert.equal(partial.status, 'partial')
  assert.deepEqual(partial.missing, ['IVANOVA', 'SLAVINA', 'GEORGIEVA'])
  const twice = addSightings(once, matchNames(wordsOf(FRONT_2024), SLAVINA, 'cyrillic'))
  assert.deepEqual(nameVerdict(twice, SLAVINA, 'cyrillic'), {
    status: 'verified', last: 'ИВАНОВА', first: 'СЛАВИНА', middle: 'ГЕОРГИЕВА', missing: [],
    confirmed: { IVANOVA: 'ИВАНОВА', SLAVINA: 'СЛАВИНА', GEORGIEVA: 'ГЕОРГИЕВА' }, contested: [], corrected: {},
    confirmsCodeLines: true,
  })
  assert.deepEqual(partial.confirmed, {})
})

test('nameVerdict keeps a token unconfirmed while two spellings of it tie, and reports nothing read as none', () => {
  const tokens = { last: ['PETROV'], given: ['PETAR'], truncated: false }
  const sightings = { PETROV: { ПЕТРОВ: 2 }, PETAR: { ПЕТЪР: 2, ПЕТАР: 2 } }
  const verdict = nameVerdict(sightings, tokens, 'cyrillic')
  assert.equal(verdict.status, 'partial')
  assert.deepEqual(verdict.missing, ['PETAR'])
  assert.equal(verdict.last, 'ПЕТРОВ')
  assert.deepEqual(verdict.confirmed, { PETROV: 'ПЕТРОВ' })
  assert.equal(nameVerdict({}, tokens, 'cyrillic').status, 'none')
  assert.equal(nameVerdict({ PETAR: { ПЕТЪР: 3, ПЕТАР: 1 } }, tokens, 'cyrillic').first, 'ПЕТЪР')
})

test('nameVerdict confirms a contested token only with a lead of two frames, and lists it as contested', () => {
  const tokens = { last: ['PETROV'], given: ['PETAR'], truncated: false }
  const close = nameVerdict({ PETROV: { ПЕТРОВ: 2 }, PETAR: { ПЕТЪР: 2, ПЕТАР: 1 } }, tokens, 'cyrillic')
  assert.deepEqual(close.missing, ['PETAR'])
  const clear = nameVerdict({ PETROV: { ПЕТРОВ: 2 }, PETAR: { ПЕТЪР: 3, ПЕТАР: 1 } }, tokens, 'cyrillic')
  assert.equal(clear.status, 'verified')
  assert.deepEqual(clear.confirmed, { PETROV: 'ПЕТРОВ', PETAR: 'ПЕТЪР' })
  assert.deepEqual(clear.contested, ['PETAR'])
})

test('nameVerdict in Latin is verified when the last name has been read once (it only proves this is the front)', () => {
  const tokens = { last: ['MUSTERMANN'], given: ['ERIKA'], truncated: false }
  assert.equal(nameVerdict({ MUSTERMANN: { MUSTERMANN: 1 } }, tokens, 'latin').status, 'verified')
  assert.deepEqual(nameVerdict({ MUSTERMANN: { MUSTERMAN: 1, MUSTERMANN: 2 } }, tokens, 'latin').confirmed, { MUSTERMANN: 'MUSTERMANN' })
  assert.equal(nameVerdict({ ERIKA: { ERIKA: 1 } }, tokens, 'latin').status, 'partial')
  assert.equal(nameVerdict({}, { last: [], given: [], truncated: false }, 'latin').status, 'none')
})

// The code lines as a phone read them once: a stray I before the last name and V misread as W (no check digit covers
// names), against the same real front read.
const MISREAD = Object.freeze({ last: ['IIVANOVA'], given: ['SLAWINA', 'GEORGIEVA'], truncated: false })

/** Read the same front words for `frames` frames, exact and near matches alike, as the scanner does. */
function readFrames(words, tokens, frames) {
  let sightings = {}
  let near = {}
  for (let frame = 0; frame < frames; frame += 1) {
    const matches = matchNames(words, tokens, 'cyrillic')
    sightings = addSightings(sightings, matches)
    near = addSightings(near, nearMatches(words, tokens, matches))
  }
  return nameVerdict(sightings, tokens, 'cyrillic', near)
}

test('a front read alike in three frames corrects code-line names that were misread, and says so', () => {
  const words = wordsOf(FRONT_2024)
  assert.deepEqual(nearMatches(words, MISREAD, matchNames(words, MISREAD, 'cyrillic')), [
    { token: 'IIVANOVA', spelling: 'ИВАНОВА' },
    { token: 'SLAWINA', spelling: 'СЛАВИНА' },
  ])
  const twice = readFrames(words, MISREAD, 2)
  assert.equal(twice.status, 'partial')
  assert.deepEqual(twice.missing, ['IIVANOVA', 'SLAWINA'])
  assert.deepEqual(twice.corrected, {})
  assert.deepEqual(readFrames(words, MISREAD, 3), {
    status: 'verified', last: 'ИВАНОВА', first: 'СЛАВИНА', middle: 'ГЕОРГИЕВА', missing: [],
    confirmed: { IIVANOVA: 'ИВАНОВА', SLAWINA: 'СЛАВИНА', GEORGIEVA: 'ГЕОРГИЕВА' }, contested: [],
    corrected: { IIVANOVA: 'IVANOVA', SLAWINA: 'SLAVINA' }, confirmsCodeLines: false,
  })
})

test('a correction never replaces a spelling that transliterates exactly, however often a near one is read', () => {
  const tokens = { last: ['PETROV'], given: ['STOYAN'], truncated: false }
  const verdict = nameVerdict({ PETROV: { ПЕТРОВ: 1 }, STOYAN: { СТОЯН: 2 } }, tokens, 'cyrillic', { PETROV: { ПЕТРОБ: 5 } })
  assert.equal(verdict.status, 'partial')
  assert.deepEqual(verdict.missing, ['PETROV'])
  assert.deepEqual(verdict.corrected, {})
})

test('a near spelling corrects only with a lead of two frames over another near spelling', () => {
  const tokens = { last: ['IIVANOVA'], given: [], truncated: false }
  assert.equal(nameVerdict({}, tokens, 'cyrillic', { IIVANOVA: { ИВАНОВА: 3, ИВАНОВ: 2 } }).status, 'partial')
  const clear = nameVerdict({}, tokens, 'cyrillic', { IIVANOVA: { ИВАНОВА: 4, ИВАНОВ: 2 } })
  assert.equal(clear.status, 'verified')
  assert.deepEqual(clear.corrected, { IIVANOVA: 'IVANOVA' })
})

test('nearMatches never takes printed labels or short names, and skips words already matched exactly', () => {
  const labels = wordsOf('ЛИЧНА КАРТА Дата на раждане Пол Жена АНИ')
  assert.deepEqual(nearMatches(labels, { last: ['MARTA'], given: ['DANA', 'ANA'], truncated: false }, []), [])
  const tokens = { last: ['PETRVA'], given: ['PETRA'], truncated: false }
  const exact = matchNames(['ПЕТРА', 'ПЕТРОВА'], tokens, 'cyrillic')
  assert.deepEqual(exact, [{ token: 'PETRA', spelling: 'ПЕТРА' }])
  assert.deepEqual(nearMatches(['ПЕТРА', 'ПЕТРОВА'], tokens, exact), [{ token: 'PETRVA', spelling: 'ПЕТРОВА' }])
})

test('nearMatches takes the closest word, and allows two misread letters only in names of eight or more', () => {
  const long = { last: ['GEORGIEWA'], given: [], truncated: false }
  assert.deepEqual(nearMatches(['ГЕОРГИЕВ', 'ГЕОРГИЕВА'], long, []), [{ token: 'GEORGIEWA', spelling: 'ГЕОРГИЕВА' }])
  assert.deepEqual(nearMatches(['ГЕОРГИЕВ'], long, []), [{ token: 'GEORGIEWA', spelling: 'ГЕОРГИЕВ' }])
  assert.deepEqual(nearMatches(['ИВАНОВ'], { last: ['IVANOWA'], given: [], truncated: false }, []), [])
})

test('a name printed twice (last name and father\'s name) can correct the misread second one', () => {
  const tokens = { last: ['IVANOVA'], given: ['MARIA', 'IVANOWA'], truncated: false }
  const words = ['ИВАНОВА', 'МАРИЯ', 'ИВАНОВА']
  assert.deepEqual(nearMatches(words, tokens, matchNames(words, tokens, 'cyrillic')), [{ token: 'IVANOWA', spelling: 'ИВАНОВА' }])
  const verdict = readFrames(words, tokens, 3)
  assert.equal(verdict.status, 'verified')
  assert.equal(verdict.middle, 'ИВАНОВА')
  assert.deepEqual(verdict.corrected, { IVANOWA: 'IVANOVA' })
})

test('nameVerdict in Latin never uses near spellings and never confirms the code lines', () => {
  const tokens = { last: ['MUSTERMANN'], given: ['ERIKA'], truncated: false }
  const verdict = nameVerdict({}, tokens, 'latin', { MUSTERMANN: { МУСТЕРМАН: 5 } })
  assert.equal(verdict.status, 'none')
  assert.deepEqual(verdict.corrected, {})
  assert.equal(nameVerdict({ MUSTERMANN: { MUSTERMANN: 1 } }, tokens, 'latin').confirmsCodeLines, false)
})
