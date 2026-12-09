// The foot of a guest's card: a problem with the last save, the draft's save status, and the buttons (Back,
// Continue or Save guest, Cancel).
import { Button, Cluster, Notice, Text } from '#/ui'
import type { CardView } from './card-parts'
import type { CheckInT, checkInMessages } from './messages'
import type { CardProblem, SaverState } from './use-guest-saver'

export interface CardActionsProps {
  readonly t: CheckInT
  readonly view: CardView
  readonly saverState: SaverState
  readonly isConfirming: boolean
  readonly onBack: () => void
  readonly onContinue: () => void
  readonly onCancel?: () => void
}

const PROBLEM_TEXT = {
  busy: 'busyTryAgain',
  lead_exists: 'errLeadExists',
  too_many_guests: 'errTooMany',
  guest_not_found: 'errGuestGone',
  guest_confirmed: 'errGuestConfirmed',
  other: 'generalError',
} as const satisfies Record<
  Exclude<CardProblem, 'unavailable'>,
  keyof (typeof checkInMessages)['en']
>

export function CardActions({
  t,
  view,
  saverState,
  isConfirming,
  onBack,
  onContinue,
  onCancel,
}: CardActionsProps) {
  const { problem, status } = saverState
  return (
    <>
      {problem === null || problem === 'unavailable' ? null : (
        // Busy is no mistake of the guest's: a calm note, and the card keeps what was typed for the next try.
        <Notice tone={problem === 'busy' ? 'info' : 'danger'}>
          {t(PROBLEM_TEXT[problem])}
        </Notice>
      )}
      <Text size="sm" tone="soft" className="check-in-save-status">
        <span role="status">
          {status === 'saving' ? t('saving') : null}
          {status === 'saved' ? t('draftSaved') : null}
          {status === 'failed' && problem === null ? t('draftFailed') : null}
        </span>
      </Text>
      <Cluster gap="sm" className="check-in-actions">
        {view === 'document' ? (
          <Button variant="quiet" onClick={onBack}>
            {t('back')}
          </Button>
        ) : null}
        {/* Two keys, so they are two buttons: one reused element would turn into the submit button during the
            Continue press, and that same press would then save the guest. */}
        {view === 'about' ? (
          <Button key="continue" variant="primary" onClick={onContinue}>
            {t('continue')}
          </Button>
        ) : (
          <Button
            key="save"
            type="submit"
            variant="primary"
            isLoading={isConfirming}
          >
            {t('saveGuest')}
          </Button>
        )}
        {onCancel === undefined ? null : (
          <Button variant="quiet" onClick={onCancel}>
            {t('cancel')}
          </Button>
        )}
      </Cluster>
    </>
  )
}
