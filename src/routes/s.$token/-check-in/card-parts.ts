// A guest's card is shown one short screen at a time: "about" (who the guest is), then "document". After a scan
// the card opens on "review", a list of what was read. This file says which screen each field is on.

export type CardPart = 'about' | 'document'
/** What the card is showing: one of its two screens of fields, or the list of what a scan read. */
export type CardView = CardPart | 'review'

const DOCUMENT_FIELDS: ReadonlySet<string> = new Set([
  'documentType',
  'documentNumber',
  'documentCountry',
  'documentIssuedOn',
  'issueDateNotPrinted',
  'arrivalOn',
  'departureOn',
])

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** The screen a field is on; a field this file does not know is looked for on the first screen. */
export function partOfField(field: string): CardPart {
  return DOCUMENT_FIELDS.has(field) ? 'document' : 'about'
}

/** An ISO day as the guest reads it in a document: 17.05.1990. Anything else is returned as it is. */
export function formatCardDate(value: string): string {
  const match = ISO_DAY.exec(value)
  return match === null ? value : `${match[3]}.${match[2]}.${match[1]}`
}
