// The ЕСТИ CSV columns, in file order: the header name the portal expects and where the value comes from.
// Names and order are from the interface description (docs/research/esti-switchbot.md, "CSV channel"). The
// portal's own spelling "Accomodation" is kept on purpose. P0.5 step 2 is the real check of this list.
import type { EstiRow } from '#/modules/registration'

export interface CsvColumn {
  readonly header: string
  readonly value: (row: EstiRow) => string
}

export const ESTI_CSV_COLUMNS: readonly CsvColumn[] = [
  { header: 'AccomodationPlaceUin', value: (r) => r.content.placeUin },
  { header: 'AccomodationRegisterUin', value: (r) => r.registerUin },
  { header: 'RegistrationDate', value: (r) => r.content.registrationDate },
  { header: 'IdentityNumber', value: (r) => r.content.identityNumber },
  { header: 'FirstName', value: (r) => r.content.firstName },
  { header: 'MiddleName', value: (r) => r.content.middleName },
  { header: 'LastName', value: (r) => r.content.lastName },
  { header: 'BirthDate', value: (r) => r.content.birthDate },
  { header: 'GenderTypeCode', value: (r) => r.content.genderTypeCode },
  {
    header: 'IdentityDocumentTypeCode',
    value: (r) => r.content.identityDocumentTypeCode,
  },
  {
    header: 'IdentityDocumentNumber',
    value: (r) => r.content.identityDocumentNumber,
  },
  {
    header: 'IdentityDocumentCountryCode',
    value: (r) => r.content.identityDocumentCountryCode,
  },
  { header: 'Floor', value: (r) => r.content.floor },
  { header: 'Room', value: (r) => r.content.room },
  { header: 'CheckInDate', value: (r) => r.content.checkInDate },
  { header: 'CheckOutDate', value: (r) => r.content.checkOutDate },
  { header: 'TouristPackage', value: (r) => r.content.touristPackage },
  { header: 'AvgNightPrice', value: (r) => r.content.avgNightPrice },
  { header: 'RegistrationTypeCode', value: (r) => r.action },
]
