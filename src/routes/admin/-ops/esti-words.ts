import type { EstiGuestItem } from '#/server/admin/esti-work'

export const BLOCKER_WORDS: Readonly<
  Record<NonNullable<EstiGuestItem['reason']>, string>
> = {
  identity_unreadable: 'ID data could not be read',
  apartment_unassigned: 'Assign an apartment in Beds24',
  stay_unconfirmed: 'Booking not confirmed',
  missing_field: 'Guest details are incomplete',
  too_long: 'A guest field exceeds the ЕСТИ limit',
  invalid_value: 'Check the registration details',
  invalid_dates: 'Check the guest’s arrival and departure dates',
  times_not_set: 'Set check-in and check-out times',
  price_missing: 'Set the average night price',
  place_uin_missing: 'Set the ЕСТИ place ID',
}

export const STATE_WORDS: Readonly<Record<EstiGuestItem['state'], string>> = {
  blocked: 'Blocked',
  held: 'On hold',
  waiting: 'Waiting for arrival day',
  ready: 'Ready to export',
  exported: 'Exported, awaiting submission',
  submitted: 'Submitted',
  done_in_portal: 'Registered in the portal',
  correction_due: 'Correction due in the portal',
}
