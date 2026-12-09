// The top of the check-in page on its first screen and once check-in is complete: the title, the stay's dates and
// the booked party.
import { Heading, Lede, formatDay, useLocale, useT } from '#/ui'
import type { CheckInFormView } from '#/server/guest/check-in'
import { bookedParty, checkInMessages } from './messages'

export function CheckInIntro({
  stay,
}: {
  readonly stay: CheckInFormView['stay']
}) {
  const t = useT(checkInMessages)
  const locale = useLocale()
  return (
    <>
      <Heading level={1} kicker={t('kicker')}>
        {t('pageTitle')}
      </Heading>
      <Lede>
        {t('stayDates', {
          arrival: formatDay(stay.arrivalOn, locale),
          departure: formatDay(stay.departureOn, locale),
        })}
        {' · '}
        {t('bookedGuests', {
          party: bookedParty(t, stay.numAdult, stay.numChild),
        })}
      </Lede>
    </>
  )
}
