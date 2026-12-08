// Adulthood on a given day. The age arithmetic itself is shared (#/shared/age), so the scanner and the ЕСТИ rules
// count years the same way.
import { ageOn } from '#/shared/age'

export const ADULT_AGE = 18

/** Under 18 on the given day (the guest's arrival day). Both days must be valid calendar days. */
export function isMinorOn(birthDate: string, day: string): boolean {
  return ageOn(birthDate, day) < ADULT_AGE
}
