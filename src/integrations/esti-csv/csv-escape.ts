// Semicolon-separated values with RFC 4180 quoting: a field is quoted only when it holds the separator, a quote
// or a line break, and quotes inside are doubled.
const FIELD_SEPARATOR = ';'

const NEEDS_QUOTES = /[;"\r\n]/

export function escapeField(value: string): string {
  return NEEDS_QUOTES.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

export function joinRecord(fields: readonly string[]): string {
  return fields.map(escapeField).join(FIELD_SEPARATOR)
}
