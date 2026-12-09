// The three parts of "Arrival and times": the no-show buttons, the left-early form and the check-in / check-out time
// override form. Each gets the stay and the section's action; the two that ask first call back to open the dialog.
import type { SubmitEvent } from 'react'
import {
  clearLeftEarlyFn,
  clearNoShowFn,
  clearTimeOverrideFn,
  setTimeOverrideFn,
} from '#/server/admin/stay-actions'
import type { StayDetail } from '#/server/admin/stays-work'
import { sofiaTimeOf } from '#/shared/sofia-time'
import { Button, Cluster, DateField, Text, TextField, formatDay } from '#/ui'
import type { AdminAction } from '../-shared/use-admin-action'
import { otherDayNote } from './override-day'

/** The override side's Sofia time as the form shows it, or empty when the side keeps the usual time. */
function timeOf(iso: string | null, overridden: boolean): string {
  return !overridden || iso === null ? '' : sofiaTimeOf(new Date(iso))
}

const textOf = (form: FormData, name: string): string | null => {
  const value = form.get(name)
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

interface PartProps {
  readonly detail: StayDetail
  readonly action: AdminAction
}

export function NoShowRow({
  detail,
  action,
  onAsk,
}: PartProps & { readonly onAsk: () => void }) {
  const { stay, can } = detail
  return (
    <Cluster gap="sm">
      {can.markNoShow ? (
        <Button
          variant="secondary"
          isLoading={action.busy === 'no-show'}
          onClick={onAsk}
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
              clearNoShowFn({ data: { stayId: stay.id } }),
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
  )
}

export function LeftEarlyForm({
  detail,
  action,
  leftOn,
  onLeftOnChange,
  onAsk,
}: PartProps & {
  readonly leftOn: string
  readonly onLeftOnChange: (day: string) => void
  readonly onAsk: () => void
}) {
  const { stay, can } = detail
  return (
    <form
      className="stay-inline-form"
      onSubmit={(event) => {
        event.preventDefault()
        onAsk()
      }}
    >
      <DateField
        label="Left early on"
        hint="The last night stays the night before this day."
        name="leftEarlyOn"
        min={stay.arrivalOn}
        max={stay.departureOn}
        value={leftOn}
        onChange={(event) => onLeftOnChange(event.currentTarget.value)}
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
                clearLeftEarlyFn({ data: { stayId: stay.id } }),
              )
            }
          >
            Undo “left early”
          </Button>
        ) : null}
      </Cluster>
    </form>
  )
}

export interface TimeDefaults {
  readonly checkInTime: string | null
  readonly checkOutTime: string | null
}

export function TimesForm({
  detail,
  action,
  defaults,
}: PartProps & { readonly defaults: TimeDefaults }) {
  const { stay, can } = detail
  const checkInTime = timeOf(stay.checkInAt, stay.overridden.checkIn)
  const checkOutTime = timeOf(stay.checkOutAt, stay.overridden.checkOut)

  const saveTimes = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const inTime = textOf(form, 'checkInTime')
    const outTime = textOf(form, 'checkOutTime')
    await action.run('times', () =>
      setTimeOverrideFn({
        data: {
          stayId: stay.id,
          checkInDay: inTime === null ? null : stay.arrivalOn,
          checkInTime: inTime,
          checkOutDay: outTime === null ? null : stay.departureOn,
          checkOutTime: outTime,
        },
      }),
    )
  }

  return (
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
        . The days stay as booked; only the time moves. The door code is
        recreated for the new times.
      </Text>
      <fieldset className="stay-times__side">
        <legend>Check-in on {formatDay(stay.arrivalOn, 'en')}</legend>
        <TextField
          label="Time"
          name="checkInTime"
          type="time"
          width="short"
          defaultValue={checkInTime}
          hint={
            otherDayNote(
              stay.checkInAt,
              stay.overridden.checkIn,
              stay.arrivalOn,
            ) ?? undefined
          }
        />
      </fieldset>
      <fieldset className="stay-times__side">
        <legend>Check-out on {formatDay(stay.departureOn, 'en')}</legend>
        <TextField
          label="Time"
          name="checkOutTime"
          type="time"
          width="short"
          defaultValue={checkOutTime}
          hint={
            otherDayNote(
              stay.checkOutAt,
              stay.overridden.checkOut,
              stay.departureOn,
            ) ?? undefined
          }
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
                clearTimeOverrideFn({ data: { stayId: stay.id } }),
              )
            }
          >
            Back to the usual times
          </Button>
        ) : null}
      </Cluster>
    </form>
  )
}
