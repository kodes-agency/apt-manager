// The top of the check-in page: the title, and the stay's dates and booked party on their own lines with an icon each.
// The booking lines show on the first screen and once check-in is complete; the steps in between keep only the title.
import { Heading, Icon, formatDay, useLocale, useT } from '#/ui'
import type { CheckInFormView } from '#/server/guest/check-in'
import { bookedParty, checkInMessages } from './messages'

interface StayProps {
  readonly stay: CheckInFormView['stay']
}

/** The stay's dates and the party in the booking. */
export function CheckInBooking({ stay }: StayProps) {
  const t = useT(checkInMessages)
  const locale = useLocale()
  return (
    <div className="check-in-booking">
      <p>
        <Icon name="calendar" />
        {t('stayDates', {
          arrival: formatDay(stay.arrivalOn, locale),
          departure: formatDay(stay.departureOn, locale),
        })}
      </p>
      <p>
        <Icon name="person" />
        {t('bookedGuests', {
          party: bookedParty(t, stay.numAdult, stay.numChild),
        })}
      </p>
    </div>
  )
}

/** The title with the booking under it, for the page once check-in is complete. */
export function CheckInIntro({ stay }: StayProps) {
  const t = useT(checkInMessages)
  return (
    <div className="check-in-intro">
      <Heading level={1} kicker={t('kicker')}>
        {t('pageTitle')}
      </Heading>
      <CheckInBooking stay={stay} />
    </div>
  )
}
