// The ЕСТИ fields of each apartment: the place id ЕСТИ gave the property, the floor and
// the default night price on the ЕСТИ rows. One form per apartment; the server checks every field and stores nothing
// if one is wrong. A change applies to rows planned from now on (an exported row keeps what it reported).
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { saveApartmentEstiFn } from '#/server/admin/apartments'
import type { ApartmentEstiView } from '#/server/admin/apartments-work'
import { Button, Card, Heading, Stack, Text, TextField } from '#/ui'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'

const FIELDS = ['estiPlaceUin', 'floor', 'estiAvgNightPrice'] as const

function ApartmentEstiForm({
  apartment,
}: {
  readonly apartment: ApartmentEstiView
}) {
  const router = useRouter()
  const { isBusy, line, run, clear } = useAdminAction()
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  const title = `Apartment ${apartment.code}`
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (name: (typeof FIELDS)[number]) =>
      String(form.get(name) ?? '').trim()
    void run(async () => {
      const outcome = await saveApartmentEstiFn({
        data: {
          apartmentId: apartment.id,
          values: {
            estiPlaceUin: text('estiPlaceUin'),
            floor: text('floor'),
            estiAvgNightPrice: text('estiAvgNightPrice'),
          },
        },
      })
      if (!outcome.ok) {
        setErrors(outcome.issues)
        return {
          tone: 'danger',
          text:
            outcome.kind === 'not_found'
              ? 'This apartment is not known.'
              : 'Nothing was saved. Check the marked fields.',
        }
      }
      setErrors({})
      await router.invalidate()
      return {
        tone: 'success',
        text:
          outcome.changed === 0
            ? 'Nothing changed.'
            : `Saved ${outcome.changed} ${outcome.changed === 1 ? 'field' : 'fields'} of ${apartment.code}.`,
      }
    })
  }
  return (
    <form
      className="ui-stack ui-gap-md"
      onSubmit={submit}
      onChange={clear}
      aria-label={`ЕСТИ fields of ${title}`}
      noValidate
    >
      <Heading level={3} size="sm">
        {title}
      </Heading>
      <TextField
        label="ЕСТИ place id"
        hint="Letters, digits and inner hyphens, as the ЕСТИ portal shows it. Empty: nothing can be exported for this apartment."
        name="estiPlaceUin"
        defaultValue={apartment.estiPlaceUin ?? ''}
        autoComplete="off"
        error={errors.estiPlaceUin}
      />
      <TextField
        label="Floor"
        name="floor"
        defaultValue={apartment.floor === null ? '' : String(apartment.floor)}
        inputMode="numeric"
        autoComplete="off"
        width="short"
        error={errors.floor}
      />
      <TextField
        label="Default night price (euro)"
        hint="Used on the ЕСТИ rows unless the stay has its own price."
        name="estiAvgNightPrice"
        defaultValue={apartment.estiAvgNightPrice ?? ''}
        inputMode="decimal"
        autoComplete="off"
        width="short"
        error={errors.estiAvgNightPrice}
      />
      <div>
        <Button type="submit" variant="primary" isLoading={isBusy}>
          Save {apartment.code}
        </Button>
      </div>
      <ActionStatus line={line} />
    </form>
  )
}

export function ApartmentEstiPanel({
  apartments,
}: {
  readonly apartments: readonly ApartmentEstiView[]
}) {
  return (
    <Card as="section" title="ЕСТИ place of each apartment" titleLevel={2}>
      <Stack gap="lg">
        <Text tone="soft">
          What the ЕСТИ rows say about each apartment. A change applies to rows
          planned from now on. Rows already exported keep their price and place
          id. A changed floor is different: it creates a correction for each
          guest already exported.
        </Text>
        <div className="ops-grid-2">
          {apartments.map((apartment) => (
            <ApartmentEstiForm key={apartment.id} apartment={apartment} />
          ))}
        </div>
      </Stack>
    </Card>
  )
}
