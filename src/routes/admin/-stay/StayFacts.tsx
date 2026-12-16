// The stay at a glance: booking, lead guest, party size, the effective check-in and check-out (with the owner's
// override marked) and the arrival outcome.
import type { StayDetail } from '#/server/admin/stays-work'
import { Card, FactList, formatDay, formatSofiaDateTime } from '#/ui'
import { STAY_STATUS_WORDS } from './status-words'
import { departureConflict } from './agenda'

const CHANNELS: Readonly<Record<string, string>> = {
  airbnb: 'Airbnb',
  booking: 'Booking.com',
  vrbo: 'Vrbo',
  direct: 'Direct',
  other: 'Other',
}

function timeOf(iso: string | null, overridden: boolean): string {
  if (iso === null) return 'Not set (see Settings)'
  const text = formatSofiaDateTime(new Date(iso), 'en')
  return overridden ? `${text} (changed by you)` : text
}

export function StayFacts({ detail }: { readonly detail: StayDetail }) {
  const { stay } = detail
  const outcome = [
    stay.noShow
      ? `Did not arrive (marked by ${stay.noShow.by === 'owner' ? 'you' : 'Beds24'})`
      : null,
    stay.leftEarlyOn
      ? departureConflict(stay)
        ? `The early departure on ${formatDay(stay.leftEarlyOn, 'en')} is outside the current booking. Correct or clear it in Arrival and times.`
        : `Left early on ${formatDay(stay.leftEarlyOn, 'en')}`
      : null,
  ].filter((line): line is string => line !== null)
  return (
    <Card as="section" tone="plain" title="Booking" titleLevel={2}>
      <FactList
        facts={[
          {
            term: 'Status',
            value: `${STAY_STATUS_WORDS[stay.status]}${stay.cancelledAt ? `, ${formatSofiaDateTime(new Date(stay.cancelledAt), 'en')}` : ''}`,
          },
          {
            term: 'Beds24 booking',
            value: `${stay.beds24BookingId} · ${CHANNELS[stay.channel] ?? stay.channel}`,
          },
          { term: 'Lead guest', value: stay.leadName ?? 'Not given' },
          {
            term: 'Party',
            value: `${stay.numAdult} adult${stay.numAdult === 1 ? '' : 's'}${stay.numChild > 0 ? `, ${stay.numChild} child${stay.numChild === 1 ? '' : 'ren'}` : ''}`,
          },
          {
            term: 'Check-in',
            value: timeOf(stay.checkInAt, stay.overridden.checkIn),
          },
          {
            term: 'Check-out',
            value: timeOf(stay.checkOutAt, stay.overridden.checkOut),
          },
          ...(outcome.length > 0
            ? [{ term: 'Arrival', value: outcome.join('. ') }]
            : []),
          ...(stay.purged ? [{ term: 'Personal data', value: 'Purged' }] : []),
        ]}
      />
    </Card>
  )
}
