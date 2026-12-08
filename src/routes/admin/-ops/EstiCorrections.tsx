// Corrections due: UPD and DEL rows kept out of the CSV until ЕСТИ confirms how it matches them. The owner makes
// each one in the portal by hand and taps "Done". Each row names the guest (first name and initial, as on the stay
// page), what changed (field names, never values) and the id ЕСТИ shows for the entry when the owner stored it.
import { useRouter } from '@tanstack/react-router'
import { correctionDoneFn } from '#/server/admin/esti'
import type { CorrectionItem } from '#/server/admin/esti-work'
import {
  Button,
  DataTable,
  EmptyState,
  Heading,
  Stack,
  Text,
  buttonClassName,
  formatDay,
} from '#/ui'
import { ActionStatus, useAction } from './use-action'

const REASONS: Readonly<Record<string, string>> = {
  out_of_date:
    'The stay changed since this list was made. The list is updated: check the new row.',
  not_found: 'This correction no longer exists.',
  not_a_pending_correction: 'This correction was already done.',
}

const FIELD_WORDS: Readonly<
  Record<CorrectionItem['changedFields'][number], string>
> = {
  arrival_on: 'arrival day',
  departure_on: 'departure day',
  check_in_time: 'check-in time',
  check_out_time: 'check-out time',
  room: 'room',
  avg_night_price: 'night price',
  floor: 'floor',
  guest_details: "the guest's ID details",
}

export function changeWords(item: CorrectionItem): string {
  if (item.action === 'DEL') return 'The whole entry'
  if (item.changedFields.length === 0) return 'See the stay'
  const words = item.changedFields.map((field) => FIELD_WORDS[field])
  const sentence = words.join(', ')
  return sentence.charAt(0).toUpperCase() + sentence.slice(1)
}

function dateRange(item: CorrectionItem): string {
  return item.arrivalOn !== null && item.departureOn !== null
    ? `${formatDay(item.arrivalOn, 'en', { withYear: true })} to ${formatDay(item.departureOn, 'en', { withYear: true })}`
    : 'Open the stay'
}

function DoneButton({ item }: { readonly item: CorrectionItem }) {
  const router = useRouter()
  const { isBusy, result, run } = useAction()
  const done = () =>
    run(async () => {
      const outcome = await correctionDoneFn({
        data: { stayId: item.stayId, registrationId: item.registrationId },
      })
      await router.invalidate()
      return outcome.ok
        ? { tone: 'success', text: 'Marked done.' }
        : {
            tone: 'danger',
            text: REASONS[outcome.reason] ?? 'Nothing was changed.',
          }
    })
  return (
    <Stack gap="xs">
      <div>
        <Button variant="primary" size="sm" isLoading={isBusy} onClick={done}>
          Done in portal
        </Button>
      </div>
      <ActionStatus result={result} />
    </Stack>
  )
}

export function EstiCorrections({
  corrections,
  correctionsInCsv,
}: {
  readonly corrections: readonly CorrectionItem[]
  readonly correctionsInCsv: boolean
}) {
  return (
    <Stack as="section" gap="md" labelledBy="corrections-heading">
      <Heading level={2} id="corrections-heading">
        Corrections due
      </Heading>
      <Text tone="soft">
        {correctionsInCsv
          ? 'Corrections go in the CSV now (Settings, ЕСТИ), so nothing is listed here.'
          : 'Changed dates and cancellations of guests already reported. Make each in the ЕСТИ portal, then tap Done.'}
      </Text>
      {correctionsInCsv ? null : (
        <DataTable
          caption="Corrections to make in the ЕСТИ portal"
          isCaptionHidden
          getRowKey={(item) => item.registrationId}
          rows={corrections}
          empty={
            <EmptyState title="No corrections due" titleLevel={3}>
              Nothing reported to ЕСТИ has changed.
            </EmptyState>
          }
          columns={[
            {
              id: 'action',
              header: 'Change',
              isRowHeader: true,
              cell: (item) =>
                item.action === 'DEL' ? 'Remove the entry' : 'Update the entry',
            },
            {
              id: 'guest',
              header: 'Guest',
              cell: (item) => item.guestName ?? 'Guest data erased',
            },
            { id: 'changed', header: 'What changed', cell: changeWords },
            {
              id: 'apartment',
              header: 'Apartment',
              cell: (item) => item.apartmentCode,
            },
            { id: 'dates', header: 'Dates', cell: dateRange },
            {
              id: 'esti-id',
              header: 'ЕСТИ id',
              cell: (item) =>
                item.estiRegistrationId ?? 'Not stored (see the batch rows)',
            },
            {
              id: 'stay',
              header: 'Stay',
              cell: (item) => (
                <a
                  className={buttonClassName({ variant: 'quiet', size: 'sm' })}
                  href={`/admin/stays/${item.stayId}`}
                >
                  Open the stay
                </a>
              ),
            },
            {
              id: 'done',
              header: 'Done?',
              cell: (item) => <DoneButton item={item} />,
            },
          ]}
        />
      )}
    </Stack>
  )
}
