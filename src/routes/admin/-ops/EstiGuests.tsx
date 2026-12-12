import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { registeredByHandFn } from '#/server/admin/esti'
import type { EstiGuestItem } from '#/server/admin/esti-work'
import {
  Button,
  Cluster,
  DataTable,
  Dialog,
  Heading,
  Stack,
  StatusPill,
  Text,
  formatDay,
} from '#/ui'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'
import { CORRECTION_REFUSALS } from './esti-refusals'
import { BLOCKER_WORDS, STATE_WORDS } from './esti-words'

function RegisteredByHand({
  guest,
  registrationId,
}: {
  readonly guest: EstiGuestItem
  readonly registrationId: string
}) {
  const router = useRouter()
  const { isBusy, line, run } = useAdminAction()
  const [asking, setAsking] = useState(false)
  const confirm = () => {
    setAsking(false)
    void run(async () => {
      const outcome = await registeredByHandFn({
        data: { stayId: guest.stayId, registrationId },
      })
      await router.invalidate()
      return outcome.ok
        ? { tone: 'success', text: 'Marked as registered by hand.' }
        : { tone: 'danger', text: CORRECTION_REFUSALS[outcome.reason] }
    })
  }
  return (
    <Stack gap="xs">
      <div>
        <Button
          variant="secondary"
          size="sm"
          isLoading={isBusy}
          onClick={() => setAsking(true)}
        >
          Registered by hand
        </Button>
      </div>
      <ActionStatus line={line} />
      <Dialog
        isOpen={asking}
        onClose={() => setAsking(false)}
        title="Already registered in the ЕСТИ portal?"
        description="Confirm only if you entered this guest yourself. The app will leave this entry out of the CSV."
        actions={
          <>
            <Button variant="quiet" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={confirm}>
              Confirm registration
            </Button>
          </>
        }
      >
        <Text>
          {guest.guestName ?? `Guest ${guest.position}`} · {guest.apartmentCode}{' '}
          · {formatDay(guest.arrivalOn, 'en', { withYear: true })}
        </Text>
      </Dialog>
    </Stack>
  )
}

const tones = {
  ready: 'progress',
  waiting: 'waiting',
  exported: 'progress',
  submitted: 'done',
  done_in_portal: 'done',
  blocked: 'problem',
  correction_due: 'problem',
  held: 'waiting',
} as const

function GuestState({ guest }: { readonly guest: EstiGuestItem }) {
  const settings =
    guest.reason === 'times_not_set' ||
    guest.reason === 'price_missing' ||
    guest.reason === 'place_uin_missing'
  return (
    <Stack gap="xs">
      <Cluster gap="sm">
        <StatusPill kind="esti" tone={tones[guest.state]}>
          {STATE_WORDS[guest.state]}
        </StatusPill>
        {guest.manualRegistrationId ? (
          <RegisteredByHand
            key={guest.manualRegistrationId}
            guest={guest}
            registrationId={guest.manualRegistrationId}
          />
        ) : null}
      </Cluster>
      {guest.reason ? (
        <Text size="sm">
          {BLOCKER_WORDS[guest.reason]}
          {settings ? (
            <>
              {' '}
              in <a href="/admin/settings">Settings</a>
            </>
          ) : null}
          .
        </Text>
      ) : null}
    </Stack>
  )
}

const priority: Readonly<Record<EstiGuestItem['state'], number>> = {
  blocked: 0,
  correction_due: 1,
  ready: 2,
  exported: 3,
  held: 4,
  waiting: 5,
  submitted: 6,
  done_in_portal: 6,
}

export function EstiGuests({
  guests,
}: {
  readonly guests: readonly EstiGuestItem[]
}) {
  if (guests.length === 0) return null
  const ordered = [...guests].sort(
    (a, b) =>
      priority[a.state] - priority[b.state] ||
      b.arrivalOn.localeCompare(a.arrivalOn),
  )
  return (
    <Stack as="section" gap="md" labelledBy="esti-guests-heading">
      <Heading level={2} id="esti-guests-heading">
        Guest registrations
      </Heading>
      <DataTable
        caption="Guest registrations"
        isCaptionHidden
        getRowKey={(guest) => guest.guestId}
        rows={ordered}
        columns={[
          {
            id: 'guest',
            header: 'Guest',
            isRowHeader: true,
            cell: (guest) => (
              <a href={`/admin/stays/${guest.stayId}`}>
                {guest.guestName ?? `Guest ${guest.position}`}
              </a>
            ),
          },
          {
            id: 'apartment',
            header: 'Apartment',
            cell: (guest) => guest.apartmentCode ?? 'Unassigned',
          },
          {
            id: 'arrival',
            header: 'Arrival',
            cell: (guest) =>
              formatDay(guest.arrivalOn, 'en', { withYear: true }),
          },
          {
            id: 'state',
            header: 'Status',
            cell: (guest) => <GuestState guest={guest} />,
          },
        ]}
      />
    </Stack>
  )
}
