// Arrival and times: "Did not arrive" and "Left early" with their undo, and the check-in / check-out override for an
// early check-in or late check-out the owner agreed in the chat (decision 100), with its clear. "Did not arrive" and
// "Mark left early" ask first in the in-page danger dialog and say what follows (final admin review ADM-10).
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import {
  clearLeftEarlyFn,
  clearNoShowFn,
  clearTimeOverrideFn,
  markLeftEarlyFn,
  markNoShowFn,
  setTimeOverrideFn,
} from '#/server/admin/stay-actions'
import type { StayDetail } from '#/server/admin/stays-work'
import { sofiaDateOf, sofiaTimeOf } from '#/shared/sofia-time'
import {
  Button,
  Card,
  Cluster,
  DateField,
  Dialog,
  Stack,
  Text,
  TextField,
} from '#/ui'
import { ActionAnswer } from './ActionAnswer'
import { useStayAction } from './use-stay-action'

/** The override side as the form shows it: its Sofia day and time, or empty when the side keeps the usual time. */
function sideOf(
  iso: string | null,
  overridden: boolean,
): { day: string; time: string } {
  if (!overridden || iso === null) return { day: '', time: '' }
  const instant = new Date(iso)
  return { day: sofiaDateOf(instant), time: sofiaTimeOf(instant) }
}

const textOf = (form: FormData, name: string): string | null => {
  const value = form.get(name)
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

export interface ArrivalSectionProps {
  readonly detail: StayDetail
  readonly defaults: {
    readonly checkInTime: string | null
    readonly checkOutTime: string | null
  }
}

export function ArrivalSection({ detail, defaults }: ArrivalSectionProps) {
  const action = useStayAction()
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
  const checkIn = sideOf(stay.checkInAt, stay.overridden.checkIn)
  const checkOut = sideOf(stay.checkOutAt, stay.overridden.checkOut)

  const saveTimes = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    await action.run('times', () =>
      setTimeOverrideFn({
        data: {
          stayId,
          checkInDay: textOf(form, 'checkInDay'),
          checkInTime: textOf(form, 'checkInTime'),
          checkOutDay: textOf(form, 'checkOutDay'),
          checkOutTime: textOf(form, 'checkOutTime'),
        },
      }),
    )
  }

  return (
    <Card as="section" tone="sheet" title="Arrival and times" titleLevel={2}>
      <Stack gap="md">
        <Cluster gap="sm">
          {can.markNoShow ? (
            <Button
              variant="secondary"
              isLoading={action.busy === 'no-show'}
              onClick={() => setAsking('no-show')}
            >
              Did not arrive
            </Button>
          ) : null}
          {can.clearNoShow ? (
            <Button
              variant="quiet"
              isLoading={action.busy === 'no-show-undo'}
              onClick={() =>
                action.run('no-show-undo', () =>
                  clearNoShowFn({ data: { stayId } }),
                )
              }
            >
              Undo “did not arrive”
            </Button>
          ) : null}
          {stay.noShow?.by === 'beds24' ? (
            <Text size="sm" tone="soft">
              Beds24 marked this stay as a no-show; clear it there.
            </Text>
          ) : null}
        </Cluster>

        {can.markLeftEarly || can.clearLeftEarly ? (
          <form
            className="stay-inline-form"
            onSubmit={(event) => {
              event.preventDefault()
              setAsking('left-early')
            }}
          >
            <DateField
              label="Left early on"
              hint="The last night stays the night before this day."
              name="leftEarlyOn"
              min={stay.arrivalOn}
              max={stay.departureOn}
              value={leftOn}
              onChange={(event) => setLeftOn(event.currentTarget.value)}
              required
            />
            <Cluster gap="sm">
              <Button
                type="submit"
                variant="secondary"
                isLoading={action.busy === 'left-early'}
              >
                Mark left early
              </Button>
              {can.clearLeftEarly ? (
                <Button
                  variant="quiet"
                  isLoading={action.busy === 'left-early-undo'}
                  onClick={() =>
                    action.run('left-early-undo', () =>
                      clearLeftEarlyFn({ data: { stayId } }),
                    )
                  }
                >
                  Undo “left early”
                </Button>
              ) : null}
            </Cluster>
          </form>
        ) : null}

        <form
          className="stay-times"
          onSubmit={saveTimes}
          aria-labelledby="times-heading"
        >
          <p id="times-heading" className="stay-times__title">
            Early check-in or late check-out
          </p>
          <Text size="sm" tone="soft">
            Only when you agreed it in the chat. Leave a side empty to keep the
            usual time
            {defaults.checkInTime && defaults.checkOutTime
              ? ` (check-in ${defaults.checkInTime}, check-out ${defaults.checkOutTime})`
              : ''}
            . The door code is recreated for the new times.
          </Text>
          <fieldset className="stay-times__side">
            <legend>Check-in</legend>
            <DateField
              label="Day"
              name="checkInDay"
              defaultValue={checkIn.day}
            />
            <TextField
              label="Time"
              name="checkInTime"
              type="time"
              width="short"
              defaultValue={checkIn.time}
            />
          </fieldset>
          <fieldset className="stay-times__side">
            <legend>Check-out</legend>
            <DateField
              label="Day"
              name="checkOutDay"
              defaultValue={checkOut.day}
            />
            <TextField
              label="Time"
              name="checkOutTime"
              type="time"
              width="short"
              defaultValue={checkOut.time}
            />
          </fieldset>
          <Cluster gap="sm">
            <Button
              type="submit"
              variant="secondary"
              isLoading={action.busy === 'times'}
            >
              Save the times
            </Button>
            {can.clearTimeOverride ? (
              <Button
                variant="quiet"
                isLoading={action.busy === 'times-clear'}
                onClick={() =>
                  action.run('times-clear', () =>
                    clearTimeOverrideFn({ data: { stayId } }),
                  )
                }
              >
                Back to the usual times
              </Button>
            ) : null}
          </Cluster>
        </form>
        <ActionAnswer answer={action.answer} />
      </Stack>
      <Dialog
        isOpen={asking === 'no-show'}
        onClose={() => setAsking(null)}
        tone="danger"
        title="Mark as did not arrive?"
        description="The door code is removed from the keypad on the next five-minute run, and guests already reported to ЕСТИ get a removal. Check that this is the right stay. You can undo it, but the code comes back only on a later run."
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
