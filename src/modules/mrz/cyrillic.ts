// Bulgarian Cyrillic <-> Latin with the national table of Bulgarian identity documents (Закон за транслитерацията;
// Правилник за издаване на българските лични документи, Annex 1). Cyrillic -> Latin is exact; Latin -> Cyrillic is
// only a suggestion, because А and Ъ both give A, Й and Ь give Y, Ц and ТС give TS, Щ and ШТ give SHT.

const TO_LATIN: Readonly<Record<string, string>> = Object.freeze({
  А: 'A',
  Б: 'B',
  В: 'V',
  Г: 'G',
  Д: 'D',
  Е: 'E',
  Ж: 'ZH',
  З: 'Z',
  И: 'I',
  Й: 'Y',
  К: 'K',
  Л: 'L',
  М: 'M',
  Н: 'N',
  О: 'O',
  П: 'P',
  Р: 'R',
  С: 'S',
  Т: 'T',
  У: 'U',
  Ф: 'F',
  Х: 'H',
  Ц: 'TS',
  Ч: 'CH',
  Ш: 'SH',
  Щ: 'SHT',
  Ъ: 'A',
  Ь: 'Y',
  Ю: 'YU',
  Я: 'YA',
})
// Longest first, so SHT is read before SH.
const DIGRAPHS: ReadonlyArray<readonly [string, string]> = Object.freeze([
  ['SHT', 'Щ'],
  ['ZH', 'Ж'],
  ['TS', 'Ц'],
  ['CH', 'Ч'],
  ['SH', 'Ш'],
  ['YU', 'Ю'],
  ['YA', 'Я'],
])
const SINGLES: Readonly<Record<string, string>> = Object.freeze({
  A: 'А',
  B: 'Б',
  V: 'В',
  G: 'Г',
  D: 'Д',
  E: 'Е',
  Z: 'З',
  I: 'И',
  Y: 'Й',
  K: 'К',
  L: 'Л',
  M: 'М',
  N: 'Н',
  O: 'О',
  P: 'П',
  R: 'Р',
  S: 'С',
  T: 'Т',
  U: 'У',
  F: 'Ф',
  H: 'Х',
})
const WORD_FINAL_IA = 'IA'

/**
 * Latin spelling of Bulgarian Cyrillic text, upper-cased, as printed in the MRZ of a Bulgarian document. A word-final
 * ИЯ is written IA. Characters that are not Bulgarian letters are kept as they are.
 */
export function transliterateBg(text: string | null | undefined): string {
  return String(text ?? '')
    .toUpperCase()
    .replace(/ИЯ(?![А-Я])/g, WORD_FINAL_IA)
    .replace(/[А-Я]/g, (letter) => TO_LATIN[letter] ?? letter)
}

/** Cyrillic suggestion for one upper-case Latin word. */
function suggestWord(word: string): string {
  let out = ''
  let index = 0
  while (index < word.length) {
    if (index === word.length - 2 && word.endsWith(WORD_FINAL_IA))
      return `${out}ИЯ`
    const digraph = DIGRAPHS.find(([latin]) => word.startsWith(latin, index))
    if (digraph) {
      out += digraph[1]
      index += digraph[0].length
    } else {
      const letter = word.charAt(index)
      out += SINGLES[letter] ?? letter
      index += 1
    }
  }
  return out
}

/**
 * A Cyrillic spelling of a Latin MRZ name that transliterates back to it: the commoner letter wherever the table is
 * ambiguous (А for A, Й for Y, Ц for TS, Щ for SHT). Only a starting point for the guest to check.
 */
export function suggestCyrillic(latin: string | null | undefined): string {
  return String(latin ?? '')
    .toUpperCase()
    .replace(/[A-Z]+/g, suggestWord)
}
