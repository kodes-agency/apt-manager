// The seam between the guest card and the live document scanner (./scanner/). The card takes the values a scan read
// and shows them for the guest to check; whether the scanner is offered is the `checkin.scan_enabled` setting
// (`form.scanEnabled`). The scanner itself loads only when the guest taps Scan.
import type { CardValues } from './form-model'

/** What a scan can fill in; the guest still checks every value and taps Save guest. */
export type ScanSuggestions = Partial<
  Pick<
    CardValues,
    | 'citizenship'
    | 'firstName'
    | 'middleName'
    | 'lastName'
    | 'birthDate'
    | 'sex'
    | 'egn'
    | 'documentType'
    | 'documentNumber'
    | 'documentCountry'
    | 'documentIssuedOn'
  >
>
