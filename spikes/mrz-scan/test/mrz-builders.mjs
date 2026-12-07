// Test-only builders for valid ICAO 9303 MRZs (TD1, TD3) and Bulgarian ЕГН numbers.

const WEIGHTS = [7, 3, 1]

function charValue(char) {
  if (char === '<') return 0
  if (/\d/.test(char)) return Number(char)
  return char.charCodeAt(0) - 55
}

export function checkDigit(text) {
  return String([...text].reduce((sum, char, index) => sum + charValue(char) * WEIGHTS[index % 3], 0) % 10)
}

const pad = (text, length) => (text + '<'.repeat(length)).slice(0, length)

export function td3({ issuer, name, number, nationality, birth, sex, expiry, personal = '' }) {
  const line1 = pad(`P<${pad(issuer, 3)}${name}`, 44)
  const docField = pad(number, 9) + checkDigit(pad(number, 9))
  const birthField = birth + checkDigit(birth)
  const expiryField = expiry + checkDigit(expiry)
  const personalField = pad(personal, 14) + (personal ? checkDigit(pad(personal, 14)) : '<')
  const composite = checkDigit(docField + birthField + expiryField + personalField)
  const line2 = docField + pad(nationality, 3) + birthField + sex + expiryField + personalField + composite
  return [line1, line2]
}

/** A number longer than 9 characters uses the ICAO overflow: "<" at the check digit, the rest and its check digit in optional data 1. */
function td1DocumentField(number) {
  if (number.length <= 9) return pad(number, 9) + checkDigit(pad(number, 9))
  return number.slice(0, 9) + '<' + number.slice(9) + checkDigit(number)
}

export function td1({ code = 'ID', issuer, number, birth, sex, expiry, nationality, optional2 = '', name }) {
  const line1 = pad(pad(code, 2) + pad(issuer, 3) + td1DocumentField(number), 30)
  const line2NoComposite = birth + checkDigit(birth) + sex + expiry + checkDigit(expiry) + pad(nationality, 3) + pad(optional2, 11)
  const composite = checkDigit(line1.slice(5, 30) + line2NoComposite.slice(0, 7) + line2NoComposite.slice(8, 15) + line2NoComposite.slice(18, 29))
  return [line1, line2NoComposite + composite, pad(name, 30)]
}

const EGN_WEIGHTS = [2, 4, 8, 5, 10, 9, 7, 3, 6]

/** Bulgarian ЕГН: YYMMDD with month +40 for 2000s and +20 for 1800s, 3-digit serial, checksum. */
export function egn(year, month, day, serial = '123') {
  const monthCode = year >= 2000 ? month + 40 : year < 1900 ? month + 20 : month
  const body = `${String(year % 100).padStart(2, '0')}${String(monthCode).padStart(2, '0')}${String(day).padStart(2, '0')}${serial}`
  const sum = [...body].reduce((acc, digit, index) => acc + Number(digit) * EGN_WEIGHTS[index], 0)
  return body + String((sum % 11) % 10)
}
