// Fake stays, guests and apartments shared by the registration rule tests. Made-up people only. Frozen, so a test
// that mutates one fails instead of leaking into the others.
import type { Identity } from '#/modules/check-in'
import type {
  ExistingRegistration,
  PlanApartment,
  PlanGuest,
  PlanStay,
  RowSnapshot,
} from './types'

/** A fresh 32-byte row-hash key, as rowHashKeyFromEnv gives (typed arrays cannot be frozen, so not shared). */
export function hashKey(): Uint8Array {
  return new Uint8Array(32).fill(7)
}

export const BG_IDENTITY: Identity = Object.freeze({
  firstName: 'Иван',
  middleName: 'Петров',
  lastName: 'Иванов',
  birthDate: '1985-03-07',
  sex: 'M',
  citizenship: 'BG',
  egn: '8503070001',
  documentType: 'ICA',
  documentNumber: '123456789',
  documentCountry: 'BG',
  documentIssuedOn: '2020-05-01',
})

export const DE_IDENTITY: Identity = Object.freeze({
  firstName: 'Anna Maria',
  lastName: 'Schmidt',
  birthDate: '1990-11-30',
  sex: 'F',
  citizenship: 'DE',
  documentType: 'PAS',
  documentNumber: 'C01X00T47',
  documentCountry: 'DE',
  documentIssuedOn: '2021-02-03',
})

export const A10: PlanApartment = Object.freeze({
  id: 'apt-a10',
  code: 'A10',
  floor: 3,
  placeUin: 'СФ-3РФ-1Ц9-А0',
  defaultNightPrice: '120.00',
})
export const A11: PlanApartment = Object.freeze({
  id: 'apt-a11',
  code: 'A11',
  floor: 3,
  placeUin: 'СФ-3РШ-1Ц9-А0',
  defaultNightPrice: '110.5',
})

export const STAY: PlanStay = Object.freeze({
  id: 'stay-1',
  status: 'confirmed',
  apartmentId: A10.id,
  arrivalOn: '2027-01-10',
  departureOn: '2027-01-13',
  isNoShow: false,
  leftEarlyOn: null,
  priceOverride: null,
  checkInTime: '15:00',
  checkOutTime: '11:00',
  checkInOverridden: false,
  checkOutOverridden: false,
})

export function guest(
  id: string,
  identity: Identity | null = BG_IDENTITY,
  patch: Partial<PlanGuest> = {},
): PlanGuest {
  return {
    id,
    status: 'confirmed',
    arrivalOn: null,
    departureOn: null,
    identity,
    ...patch,
  }
}

/** What a row made from STAY at A10 with the default settings reports (flags unknown, as stored rows read back). */
export const STORED_SNAPSHOT: RowSnapshot = Object.freeze({
  arrivalOn: '2027-01-10',
  departureOn: '2027-01-13',
  checkInTime: '15:00',
  checkOutTime: '11:00',
  room: 'A10',
  avgNightPrice: '120.00',
  overrides: null,
})

let tick = 0
export function row(
  patch: Partial<ExistingRegistration>,
): ExistingRegistration {
  tick += 1
  return {
    id: `row-${tick}`,
    guestId: 'g1',
    apartmentId: A10.id,
    placeUin: A10.placeUin ?? '',
    registerUin: 'uin-g1-a10',
    estiRegistrationId: null,
    action: 'NEW',
    status: 'exported',
    rowHash: 'hash-old',
    snapshot: STORED_SNAPSHOT,
    createdAt: new Date(Date.UTC(2027, 0, 1, 0, 0, tick)),
    ...patch,
  }
}
