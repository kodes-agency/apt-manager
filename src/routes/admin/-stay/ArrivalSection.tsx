// Arrival and times: "Did not arrive" and "Left early" with their undo, and the check-in / check-out override for an
// early check-in or late check-out the owner agreed in the chat (decision 100), with its clear. The override picks a
// time only: the day stays the booked one, since ЕСТИ is sent the booked day. "Did not arrive" and "Mark left early"
// ask first in the in-page danger dialog and say what follows.
import { useState } from 'react'
import { markLeftEarlyFn, markNoShowFn } from '#/server/admin/stay-actions'
import type { StayDetail } from '#/server/admin/stays-work'
import { Button, Card, Dialog, Stack, Notice } from '#/ui'
import { departureConflict } from './agenda'
import { useAdminAction } from '../-shared/use-admin-action'
import { ActionAnswer } from './ActionAnswer'
import { LeftEarlyForm, NoShowRow, TimesForm } from './ArrivalForms'
import type { TimeDefaults } from './ArrivalForms'
import { noShowWords } from './door-code-words'
import { useDoorCodesPaused } from './use-door-codes-paused'

export interface ArrivalSectionProps {
  readonly detail: StayDetail
  readonly defaults: TimeDefaults
}

export function ArrivalSection({ detail, defaults }: ArrivalSectionProps) {
  const action = useAdminAction({ refresh: true })
  const isPaused = useDoorCodesPaused()
  const { stay, can } = detail
  const stayId = stay.id
  const [leftOn, setLeftOn] = useState(stay.leftEarlyOn ?? '')
  const [asking, setAsking] = useState<'no-show' | 'left-early' | null>(null)

  const markNoShow = async () => {
    setAsking(null)
    await action.run('no-show', () => markNoShowFn({ data: { stayId } }))
  }
  const markLeftEarly = async () => {
    setAsking(null)
    await action.run('left-early', () =>
      markLeftEarlyFn({ data: { stayId, day: leftOn } }),
    )
  }

  return (
    <Card as="section" tone="sheet" title="Arrival and times" titleLevel={2}>
      <Stack gap="md">
        <NoShowRow
          detail={detail}
          action={action}
          onAsk={() => setAsking('no-show')}
        />
        {departureConflict(stay) ? (
          <Notice tone="warning" title="Review early departure">
            The saved date falls outside this booking. The calendar uses the
            booked checkout until you correct or clear the date.
          </Notice>
        ) : null}
        {can.markLeftEarly || can.clearLeftEarly ? (
          <LeftEarlyForm
            detail={detail}
            action={action}
            leftOn={leftOn}
            onLeftOnChange={setLeftOn}
            onAsk={() => setAsking('left-early')}
          />
        ) : null}
        <TimesForm detail={detail} action={action} defaults={defaults} />
        <ActionAnswer line={action.line} />
      </Stack>
      <Dialog
        isOpen={asking === 'no-show'}
        onClose={() => setAsking(null)}
        tone="danger"
        title="Mark as did not arrive?"
        description={noShowWords(isPaused)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setAsking(null)}>
              Keep the stay as it is
            </Button>
            <Button variant="danger" onClick={markNoShow}>
              Did not arrive
            </Button>
          </>
        }
      />
      <Dialog
        isOpen={asking === 'left-early'}
        onClose={() => setAsking(null)}
        tone="danger"
        title="Mark as left early?"
        description="The ЕСТИ entries get this day as the departure on the next export or in the corrections list. The door code is not removed: it keeps working until the booked check-out, so use New door code if someone else should not get in."
        actions={
          <>
            <Button variant="quiet" onClick={() => setAsking(null)}>
              Keep the stay as it is
            </Button>
            <Button variant="danger" onClick={markLeftEarly}>
              Mark left early
            </Button>
          </>
        }
      />
    </Card>
  )
}
