// What one captured reading gives the check-in form: the suggestions, the date of issue worked out from the expiry
// date, and Cyrillic spellings of a Bulgarian's names. Pure. The reading itself (code lines, expiry date) stays
// here: only these values leave the module, and the guest checks every one of them.
import { suggestCyrillic } from './cyrillic'
import { suggestIssueDate } from './issue-date'
import type { IssueDateSuggestion } from './issue-date'
import { suggestCheckIn } from './suggestions'
import type { CheckInSuggestions } from './suggestions'
import type { IsoDate, ParsedMrz } from './types'

/** Cyrillic suggestions for a Bulgarian's names; the guest must check them (A can be А or Ъ, Y can be Й or Ь). */
export interface CyrillicNames {
  readonly firstName: string
  readonly middleName: string
  readonly lastName: string
}

export interface ScanResult {
  /** 'passport' for the 2-line passport format, 'id' for ID cards. */
  readonly document: 'id' | 'passport'
  readonly suggestions: CheckInSuggestions
  readonly issueDate: IssueDateSuggestion
  /** Bulgarians only; null for everyone else. */
  readonly cyrillic: CyrillicNames | null
  /** False when the name line was not read the same in two frames (no check digit covers it). */
  readonly nameAgreed: boolean
}

export function scanResultOf(
  mrz: ParsedMrz,
  {
    today,
    nameAgreed,
  }: { readonly today: IsoDate; readonly nameAgreed: boolean },
): ScanResult {
  const suggestions = suggestCheckIn(mrz, { today })
  return Object.freeze({
    document: mrz.format === 'TD3' ? 'passport' : 'id',
    suggestions,
    issueDate: suggestIssueDate(mrz, suggestions, today),
    cyrillic: suggestions.needsCyrillicNames
      ? Object.freeze({
          firstName: suggestCyrillic(suggestions.latinFirstName),
          middleName: suggestCyrillic(suggestions.latinMiddleName),
          lastName: suggestCyrillic(suggestions.latinLastName),
        })
      : null,
    nameAgreed,
  })
}
