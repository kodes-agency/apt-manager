/** A number the phone can dial: digits and a leading plus only. */
export function dialable(phone: string): string {
  return phone.replace(/[^\d+]/g, '')
}
