// Reads the owner's guest form into the identity card and the guest's own dates the server functions take. Pure: only
// the form data comes in.
import { IDENTITY_FIELDS } from '#/modules/check-in'

export function readGuestCard(form: FormData) {
  const text = (name: string): string => {
    const value = form.get(name)
    return typeof value === 'string' ? value.trim() : ''
  }
  // "No date printed" answers the date of issue for a document that prints none; a date typed beside it wins.
  const notPrinted = form.get('issueDateNotPrinted') === 'on'
  const identity = Object.fromEntries([
    ...IDENTITY_FIELDS.map((field) => [field, text(field)] as const).filter(
      ([, value]) => value !== '',
    ),
    ...(notPrinted ? [['issueDateNotPrinted', 'yes'] as const] : []),
  ])
  const own = {
    arrivalOn: text('arrivalOn') || null,
    departureOn: text('departureOn') || null,
  }
  return { identity, own, isLead: form.get('isLead') === 'on' }
}
