// The way to reach the host on the access page when no door code shows (before check-in, or while the code is being
// prepared): the night contact as a call link, and the booking chat, and the emergency number 112. Decision 80 kept the number off the page until a
// code was shown; a guest stuck outside check-in on the arrival day still needs a person.
import { Card, LinkButton, Stack, useT } from '#/ui'
import { accessMessages } from './access-messages'
import { EmergencyNumber } from './EmergencyNumber'
import { dialable } from './phone'

interface HostContactProps {
  /** The night contact, or null when the owner has set none (the chat line still shows). */
  readonly emergencyPhone: string | null
}

export function HostContact({ emergencyPhone }: HostContactProps) {
  const t = useT(accessMessages)
  return (
    <Card tone="inset" title={t('contactTitle')}>
      <Stack gap="md">
        <p className="ui-text">{t('contactChatText')}</p>
        {emergencyPhone === null ? null : (
          <Stack gap="sm">
            <p className="ui-kicker">{t('phoneLabel')}</p>
            <p className="guest-phone" translate="no">
              {emergencyPhone}
            </p>
            <div>
              <LinkButton
                href={`tel:${dialable(emergencyPhone)}`}
                variant="primary"
                size="lg"
              >
                {t('callButton')}
              </LinkButton>
            </div>
          </Stack>
        )}
        <EmergencyNumber />
      </Stack>
    </Card>
  )
}
