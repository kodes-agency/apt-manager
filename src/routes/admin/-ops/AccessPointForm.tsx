// Create or edit one access point. Only the fields that belong to the chosen way in are shown. The lockbox code is
// typed here and never comes back: an edit leaves the box empty to keep the stored code, and "Show code" is a
// separate action on the list.
import type {
  ApartmentOption,
  GuideOption,
} from '#/server/admin/access-points-work'
import { Button, Cluster } from '#/ui'
import {
  AccessPointIdentityFields,
  AccessPointVisibilityFields,
  AccessPointWayInFields,
} from './AccessPointFields'
import type { Point } from './access-point-labels'
import { useAccessPointForm } from './use-access-point-form'
import { ActionStatus } from '../-shared/ActionStatus'

interface Props {
  readonly point: Point | null
  readonly apartments: readonly ApartmentOption[]
  readonly guides: readonly GuideOption[]
  readonly onDone: () => void
}

export function AccessPointForm({ point, apartments, guides, onDone }: Props) {
  const form = useAccessPointForm(point, guides, onDone)
  return (
    <form
      className="ui-stack ui-gap-md"
      aria-label={point === null ? 'New access point' : `Edit ${point.name}`}
      onSubmit={form.submit}
      onChange={form.clear}
      noValidate
    >
      <AccessPointIdentityFields
        point={point}
        apartments={apartments}
        issues={form.issues}
        onApartmentChange={form.setApartmentId}
      />
      <AccessPointWayInFields
        point={point}
        method={form.method}
        issues={form.issues}
        onMethodChange={form.chooseMethod}
      />
      <AccessPointVisibilityFields
        point={point}
        method={form.method}
        showFrom={form.showFrom}
        apartmentId={form.apartmentId}
        guideOptions={form.guideOptions}
        issues={form.issues}
        onShowFromChange={form.chooseShowFrom}
      />
      <Cluster>
        <Button type="submit" variant="primary" isLoading={form.isBusy}>
          {point === null ? 'Add access point' : 'Save access point'}
        </Button>
        <Button variant="quiet" onClick={onDone} disabled={form.isBusy}>
          Cancel
        </Button>
      </Cluster>
      <ActionStatus line={form.line} />
    </form>
  )
}
