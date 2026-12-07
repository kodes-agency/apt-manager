// Pure front-of-document name reading: match the words OCR read on the front (or on a passport data page) to the
// names in the check-digit-verified MRZ, frame after frame. Cyrillic words must transliterate exactly to the MRZ
// spelling, and agree across two frames, before they count; Latin words only prove the guest shows the same document.
// No check digit covers the MRZ name, though, so a Cyrillic word a letter or two away from it may correct it: only
// when nothing ever spelled it exactly and the same word was read in three frames, and the guest is asked to check.
import { transliterateBg } from './cyrillic.js'

/**
 * A token is confirmed once its spelling was read in this many frames and, when OCR also read another spelling of it
 * (А/Ъ, Й/Ь, Ц/ТС ... transliterate alike), in at least LEAD_OVER_OTHERS more frames than any other.
 */
const MIN_AGREEING_FRAMES = 2
const LEAD_OVER_OTHERS = 2
/** Latin tokens at least this long may differ from the MRZ by one misread letter. */
const FUZZY_MIN_LENGTH = 6
/**
 * Correcting a misread MRZ name from the front: tokens of NEAR_MIN_LENGTH letters or more, by one letter (two from
 * LONG_NAME_LENGTH letters), once the word was read in MIN_CORRECTING_FRAMES frames: it overrules the code lines.
 */
const NEAR_MIN_LENGTH = 4
const LONG_NAME_LENGTH = 8
const MIN_CORRECTING_FRAMES = 3
/** Printed on Bulgarian ID cards and passport pages, near some names (КАРТА ~ MARTA): never a correction. */
const PRINTED_WORDS = Object.freeze([
  'РЕПУБЛИКА', 'БЪЛГАРИЯ', 'ЛИЧНА', 'КАРТА', 'ПАСПОРТ', 'ФАМИЛИЯ', 'ИМЕ', 'ПРЕЗИМЕ', 'ГРАЖДАНСТВО', 'БЪЛГАРСКО',
  'ДАТА', 'РАЖДАНЕ', 'МЯСТО', 'ПОЛ', 'МЪЖ', 'ЖЕНА', 'ВАЛИДНОСТ', 'ВАЛИДЕН', 'НОМЕР', 'ДОКУМЕНТА', 'ДОКУМЕНТ', 'ПОДПИС',
  'ИЗДАВАНЕ', 'ИЗДАДЕН', 'ИЗДАДЕНА', 'ОРГАН', 'МВР', 'ЕГН', 'ЛИЧЕН', 'КОД', 'ДЪРЖАВАТА', 'ТИП', 'ЕВРОПЕЙСКИ', 'СЪЮЗ',
])
const BULGARIAN_WORD = /^[А-Я]+$/
const LATIN_EXTRAS = Object.freeze({ Ø: 'O', Æ: 'AE', Œ: 'OE', Ł: 'L', Đ: 'D', Þ: 'TH', Ħ: 'H', Ŧ: 'T' })

/**
 * @typedef {{ last: string[], given: string[], truncated: boolean }} NameTokens Latin MRZ name tokens
 * @typedef {{ token: string, spelling: string }} NameMatch an MRZ token and the word that spells it
 * @typedef {Readonly<Record<string, Readonly<Record<string, number>>>>} Sightings token -> spelling -> frames
 * @typedef {{ status: 'verified' | 'partial' | 'none', last: string, first: string, middle: string,
 *   missing: string[], confirmed: Readonly<Record<string, string>>, contested: string[],
 *   corrected: Readonly<Record<string, string>>, confirmsCodeLines: boolean }} NameVerdict `confirmed`: token ->
 *   spelling; `contested`: tokens OCR read in more than one spelling (worth a second look even if confirmed);
 *   `corrected`: misread tokens the front corrected -> the Latin spelling of the word read instead (always worth a
 *   second look); `confirmsCodeLines`: the Cyrillic front spelled every token exactly as the code lines do
 */

const tokensOf = (text) => String(text || '').trim().split(/[\s<]+/).filter(Boolean)
const uniqueTokens = (tokens) => [...new Set([...tokens.last, ...tokens.given])]

/**
 * The name tokens of an MRZ reading. `truncated`: the MRZ ran out of room, so its last token may be cut short.
 * @param {{ fields?: { lastName?: string, firstName?: string }, nameMayBeTruncated?: boolean }} result
 * @returns {NameTokens}
 */
export function mrzNameTokens(result) {
  const fields = result.fields || {}
  return { last: tokensOf(fields.lastName), given: tokensOf(fields.firstName), truncated: Boolean(result.nameMayBeTruncated) }
}

/**
 * Upper-cased runs of two or more letters in OCR text, in any script.
 * @param {string} text
 * @returns {string[]}
 */
export function wordsOf(text) {
  return String(text || '').toUpperCase().split(/[^\p{L}]+/u).filter((word) => word.length >= 2)
}

/** Plain A-Z spelling of a Latin word: accents dropped, ß -> SS, Ø -> O ... */
const latinKey = (word) =>
  word
    .toUpperCase()
    .replace(/[ØÆŒŁĐÞĦŦ]/g, (letter) => LATIN_EXTRAS[letter])
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Z]/g, '')

/** ICAO writes Ä Ö Ü as AE OE UE (or A O U): compare without the E. */
const plainVowels = (text) => text.replace(/([AOU])E/g, '$1')

function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    previous = current
  }
  return previous[b.length]
}

function cyrillicFits(word, token, allowPrefix) {
  if (!BULGARIAN_WORD.test(word)) return false
  const latin = transliterateBg(word)
  return latin === token || (allowPrefix && latin.startsWith(token))
}

function latinFits(word, token, allowPrefix) {
  const key = latinKey(word)
  if (!key) return false
  if (key === token || plainVowels(key) === plainVowels(token)) return true
  if (allowPrefix && key.startsWith(token)) return true
  return token.length >= FUZZY_MIN_LENGTH && Math.abs(key.length - token.length) <= 1 && editDistance(key, token) <= 1
}

/**
 * The MRZ tokens a frame's words spell, in token order, the first fitting word for each. Only the very last token may
 * match a longer word, and only when the MRZ name may be truncated.
 * @param {ReadonlyArray<string>} words from {@link wordsOf}
 * @param {NameTokens} tokens
 * @param {'cyrillic' | 'latin'} script
 * @returns {NameMatch[]}
 */
export function matchNames(words, tokens, script) {
  const all = uniqueTokens(tokens)
  const fits = script === 'cyrillic' ? cyrillicFits : latinFits
  return all.flatMap((token, index) => {
    const allowPrefix = tokens.truncated && index === all.length - 1 && token.length >= 2
    const spelling = words.find((word) => fits(word, token, allowPrefix))
    return spelling ? [{ token, spelling }] : []
  })
}

/**
 * The word closest to a token (the earlier one on a tie): a Bulgarian word, not a printed label, whose Latin spelling
 * is a letter away (two for long names) but not the same. Null when there is none.
 */
function closestWord(words, token) {
  const limit = token.length >= LONG_NAME_LENGTH ? 2 : 1
  const near = words
    .filter((word) => BULGARIAN_WORD.test(word) && !PRINTED_WORDS.includes(word))
    .map((word) => ({ word, latin: transliterateBg(word) }))
    .filter(({ latin }) => latin !== token && Math.abs(latin.length - token.length) <= limit)
    .map(({ word, latin }) => ({ word, distance: editDistance(latin, token) }))
    .filter(({ distance }) => distance <= limit)
  const [closest] = [...near].sort((a, b) => a.distance - b.distance)
  return closest ? closest.word : null
}

/** The words left once each spelling has used up one occurrence: a name printed twice can serve two tokens. */
const withoutUsed = (words, spellings) =>
  spellings.reduce((left, spelling) => {
    const index = left.indexOf(spelling)
    return index < 0 ? left : [...left.slice(0, index), ...left.slice(index + 1)]
  }, [...words])

/**
 * Near spellings in one frame of the MRZ tokens no word spelled exactly: candidates to correct a misread MRZ name
 * (no check digit covers it), in token order. A printed word that already matched is not used again.
 * @param {ReadonlyArray<string>} words from {@link wordsOf}
 * @param {NameTokens} tokens
 * @param {ReadonlyArray<NameMatch>} exact the frame's Cyrillic {@link matchNames}
 * @returns {NameMatch[]}
 */
export function nearMatches(words, tokens, exact) {
  const spelled = new Set(exact.map((match) => match.token))
  return uniqueTokens(tokens)
    .filter((token) => !spelled.has(token) && token.length >= NEAR_MIN_LENGTH)
    .reduce((found, token) => {
      const spelling = closestWord(withoutUsed(words, [...exact, ...found].map((match) => match.spelling)), token)
      return spelling ? [...found, { token, spelling }] : found
    }, [])
}

/**
 * Add one frame's matches to the sightings (a new object; the input is not changed).
 * @param {Sightings} sightings
 * @param {ReadonlyArray<NameMatch>} matches
 * @returns {Sightings}
 */
export function addSightings(sightings, matches) {
  const next = matches.reduce((acc, { token, spelling }) => {
    const seen = acc[token] || {}
    return { ...acc, [token]: Object.freeze({ ...seen, [spelling]: (seen[spelling] || 0) + 1 }) }
  }, { ...sightings })
  return Object.freeze(next)
}

/** The most-read spelling of a token, how often it was read, and whether it leads every other spelling enough. */
function topSpelling(seen) {
  const ranked = Object.entries(seen || {}).sort((a, b) => b[1] - a[1])
  if (ranked.length === 0) return null
  const [[spelling, count], runnerUp] = ranked
  return { spelling, count, leads: runnerUp ? count - runnerUp[1] >= LEAD_OVER_OTHERS : true, contested: Boolean(runnerUp) }
}

/** The most-read spelling of a token, confirmed when read in enough frames and well ahead of any other spelling. */
function bestSpelling(seen) {
  const top = topSpelling(seen)
  return top && { spelling: top.spelling, confirmed: top.count >= MIN_AGREEING_FRAMES && top.leads, contested: top.contested }
}

/** The near spelling that corrects a token: never while any word spelled the token exactly. */
function correctionOf(exactSeen, nearSeen) {
  if (exactSeen) return null
  const top = topSpelling(nearSeen)
  return top && top.count >= MIN_CORRECTING_FRAMES && top.leads ? top.spelling : null
}

/**
 * Cyrillic: 'verified' once every token is confirmed, with the names assembled (first = first given token, middle =
 * the rest: Bulgarian documents put име + презиме in the MRZ given names). Latin: 'verified' once every last-name
 * token was read (it only shows the front belongs to the same document; names come from the MRZ), and a token counts
 * as confirmed once read. `confirmed` maps each confirmed token to its most-read spelling. Cyrillic only: a token
 * no word spelled exactly is confirmed by a correction from `nearSightings` (see {@link nearMatches}).
 * @param {Sightings} sightings
 * @param {NameTokens} tokens
 * @param {'cyrillic' | 'latin'} script
 * @param {Sightings} [nearSightings]
 * @returns {NameVerdict}
 */
export function nameVerdict(sightings, tokens, script, nearSightings = {}) {
  const all = uniqueTokens(tokens)
  const statusOf = (missing, anySeen) => (all.length > 0 && missing.length === 0 ? 'verified' : anySeen ? 'partial' : 'none')
  const best = Object.fromEntries(all.map((token) => [token, bestSpelling(sightings[token])]))
  const near = script === 'cyrillic' ? nearSightings : {}
  const corrections = Object.fromEntries(
    all.map((token) => [token, correctionOf(sightings[token], near[token])]).filter(([, spelling]) => spelling),
  )
  const spellingOf = (token) => corrections[token] || best[token]?.spelling || ''
  const isConfirmed = (token) => Boolean(corrections[token]) || (Boolean(best[token]) && (script === 'latin' || best[token].confirmed))
  const confirmed = Object.freeze(Object.fromEntries(all.filter(isConfirmed).map((token) => [token, spellingOf(token)])))
  const corrected = Object.freeze(
    Object.fromEntries(Object.entries(corrections).map(([token, spelling]) => [token, transliterateBg(spelling)])),
  )
  const anySeen = all.some((token) => best[token] || near[token])
  const contested = all.filter((token) => best[token]?.contested)
  if (script === 'latin') {
    const required = tokens.last.length > 0 ? tokens.last : tokens.given
    const missing = required.filter((token) => !isConfirmed(token))
    const status = statusOf(missing, anySeen)
    return { status, last: '', first: '', middle: '', missing, confirmed, contested, corrected, confirmsCodeLines: false }
  }
  const missing = all.filter((token) => !isConfirmed(token))
  const status = statusOf(missing, anySeen)
  const spell = (list) => list.map(spellingOf).filter(Boolean).join(' ')
  return {
    status,
    last: spell(tokens.last),
    first: spell(tokens.given.slice(0, 1)),
    middle: spell(tokens.given.slice(1)),
    missing,
    confirmed,
    contested,
    corrected,
    confirmsCodeLines: status === 'verified' && Object.keys(corrected).length === 0,
  }
}
