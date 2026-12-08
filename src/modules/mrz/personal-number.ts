// Personal numbers in the code lines: a Bulgarian's ЕГН, and a foreigner's own number (kept apart from the ЕГН).
import type { ParsedMrz } from './types'

/** A number that only fills the field: all zeros (or empty), or with a filler inside it (`<`, which mrz reports as a space). */
const isPlaceholderNumber = (number: string): boolean =>
  /^0*$/.test(number) || /[<\s]/.test(number)

/** The ЕГН of a Bulgarian: passport personal number or ID card optional data, 10 digits, not a placeholder. */
export function bulgarianEgnOf(mrz: ParsedMrz): string {
  const raw =
    mrz.format === 'TD3' ? mrz.fields.personalNumber : mrz.fields.optional2
  const digits = String(raw ?? '').replace(/<.*$/, '')
  return /^\d{10}$/.test(digits) && !isPlaceholderNumber(digits) ? digits : ''
}

/**
 * A foreigner's TD3 personal number, only when its own check digit passes and it is not a placeholder. It is for the
 * host's own register and never goes into the ЕГН field. TD1 optional data is not used: its meaning varies.
 */
export function foreignPersonalNumberOf(mrz: ParsedMrz): string {
  if (mrz.format !== 'TD3' || !mrz.personalNumberCheckOk) return ''
  const number = String(mrz.fields.personalNumber ?? '').replace(/[<\s]+$/, '')
  return isPlaceholderNumber(number) ? '' : number
}
