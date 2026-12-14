// The words for an access point's kinds, ways in, roles and visibility, shared by the list and the form.
import type { AccessPointsView } from '#/server/admin/access-points-work'

export type Point = AccessPointsView['points'][number]

export const KIND_LABELS: Readonly<Record<Point['kind'], string>> = {
  apartment_door: 'Apartment door',
  building_entrance: 'Building entrance',
  lockbox: 'Lockbox',
  other: 'Other',
}
export const METHOD_LABELS: Readonly<Record<Point['method'], string>> = {
  provider_code: 'SwitchBot keypad code',
  static_code: 'Fixed code',
  instructions: 'Instructions only',
}
export const ROLE_LABELS: Readonly<Record<Point['role'], string>> = {
  primary: 'Normal way in',
  fallback: 'Fallback if the code fails',
}
export const SHOW_FROM_LABELS: Readonly<Record<Point['showFrom'], string>> = {
  always: 'Always',
  after_check_in: 'After check-in',
  arrival_day: 'From the arrival day',
}

export const options = <T extends string>(
  labels: Readonly<Record<T, string>>,
) => Object.entries<string>(labels).map(([value, label]) => ({ value, label }))

export function methodOf(value: string): Point['method'] {
  return value === 'static_code' || value === 'instructions'
    ? value
    : 'provider_code'
}

export function showFromOf(value: string): Point['showFrom'] {
  return value === 'always' || value === 'arrival_day'
    ? value
    : 'after_check_in'
}
