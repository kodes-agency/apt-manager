// Test-only builders for check-digit-valid ICAO 9303 code lines (TD1, TD3) from made-up data.
// Bulgarian ЕГН numbers come from test-fixtures.test-support.ts.

const WEIGHTS = [7, 3, 1]
const LETTER_OFFSET = 55

function charValue(char: string): number {
  if (char === '<') return 0
  if (/\d/.test(char)) return Number(char)
  return char.charCodeAt(0) - LETTER_OFFSET
}

export function checkDigit(text: string): string {
  return String(
    [...text].reduce(
      (sum, char, index) => sum + charValue(char) * (WEIGHTS[index % 3] ?? 0),
      0,
    ) % 10,
  )
}

const pad = (text: string, length: number): string =>
  (text + '<'.repeat(length)).slice(0, length)

export interface Td3Spec {
  readonly issuer: string
  readonly name: string
  readonly number: string
  readonly nationality: string
  readonly birth: string
  readonly sex: string
  readonly expiry: string
  readonly personal?: string
}

export function td3({
  issuer,
  name,
  number,
  nationality,
  birth,
  sex,
  expiry,
  personal = '',
}: Td3Spec): [string, string] {
  const line1 = pad(`P<${pad(issuer, 3)}${name}`, 44)
  const docField = pad(number, 9) + checkDigit(pad(number, 9))
  const birthField = birth + checkDigit(birth)
  const expiryField = expiry + checkDigit(expiry)
  const personalField =
    pad(personal, 14) + (personal ? checkDigit(pad(personal, 14)) : '<')
  const composite = checkDigit(
    docField + birthField + expiryField + personalField,
  )
  const line2 =
    docField +
    pad(nationality, 3) +
    birthField +
    sex +
    expiryField +
    personalField +
    composite
  return [line1, line2]
}

/** A number longer than 9 characters uses the ICAO overflow: "<" at the check digit, the rest and its check digit in optional data 1. */
function td1DocumentField(number: string): string {
  if (number.length <= 9) return pad(number, 9) + checkDigit(pad(number, 9))
  return number.slice(0, 9) + '<' + number.slice(9) + checkDigit(number)
}

export interface Td1Spec {
  readonly code?: string
  readonly issuer: string
  readonly number: string
  readonly birth: string
  readonly sex: string
  readonly expiry: string
  readonly nationality: string
  readonly optional2?: string
  readonly name: string
}

export function td1({
  code = 'ID',
  issuer,
  number,
  birth,
  sex,
  expiry,
  nationality,
  optional2 = '',
  name,
}: Td1Spec): [string, string, string] {
  const line1 = pad(
    pad(code, 2) + pad(issuer, 3) + td1DocumentField(number),
    30,
  )
  const line2NoComposite =
    birth +
    checkDigit(birth) +
    sex +
    expiry +
    checkDigit(expiry) +
    pad(nationality, 3) +
    pad(optional2, 11)
  const composite = checkDigit(
    line1.slice(5, 30) +
      line2NoComposite.slice(0, 7) +
      line2NoComposite.slice(8, 15) +
      line2NoComposite.slice(18, 29),
  )
  return [line1, line2NoComposite + composite, pad(name, 30)]
}
