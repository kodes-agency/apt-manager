// The emergency number 112, under the night contact on the access page (and in its "Code not working?" dialog) and
// on the report page. It is part of the page, so it is in the copy the phone saves and shows without a connection.
// A secondary action: the host stays the first call for the door or the apartment; 112 is for police, fire and
// ambulance. Its look is in guest.css.
import { LinkButton, useT } from '#/ui'
import { EMERGENCY_NUMBER, emergencyMessages } from './emergency-messages'

export function EmergencyNumber() {
  const t = useT(emergencyMessages)
  return (
    <div className="guest-emergency">
      <p className="guest-emergency__text">
        {t('emergencyText')}{' '}
        <span className="guest-emergency__number" translate="no">
          {EMERGENCY_NUMBER}
        </span>
      </p>
      <LinkButton href={`tel:${EMERGENCY_NUMBER}`} variant="secondary">
        {t('emergencyCall')}
      </LinkButton>
    </div>
  )
}
