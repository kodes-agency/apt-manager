// Check-in and guests: where the check-in stands, "Release access" without check-in (decision 10), the guests with
// their ID fields masked, the register with every field and the date of issue (each view is logged as
// `guest_data_viewed`), and the owner's guest card to enter or correct a guest.
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { releaseAccessFn } from '#/server/admin/stay-actions'
import type { ActionResult } from '#/server/admin/action-result'
import { viewStayRegister } from '#/server/admin/stays'
import type {
  GuestView,
  RegisterGuest,
  StayDetail,
} from '#/server/admin/stays-work'
import {
  Button,
  Card,
  Cluster,
  DataTable,
  Dialog,
  FactList,
  Heading,
  Notice,
  Stack,
  Text,
  TextField,
  formatDay,
  formatSofiaDateTime,
} from '#/ui'
import type { Column } from '#/ui'
import { ActionAnswer } from './ActionAnswer'
import { EstiStayReview } from '../-ops/EstiStayReview'
import { GuestForm } from './GuestForm'
import { CHECK_IN_WORDS } from './status-words'
import { useAdminAction } from '../-shared/use-admin-action'
import type { AdminAction } from '../-shared/use-admin-action'

const GROUPS: Readonly<Record<string, string>> = {
  bg: 'Bulgarian',
  eea_ch: 'EU/EEA/Swiss',
  oecd: 'OECD',
  other: 'Other',
}
const ENTRY: Readonly<Record<string, string>> = {
  typed: 'typed by the guest',
  scanned: 'scanned by the guest',
  owner: 'entered by you',
}
const DOCUMENTS: Readonly<Record<string, string>> = {
  ICA: 'ID card',
  PAS: 'Passport',
  DRL: 'Driving licence',
}

const when = (iso: string | null): string =>
  iso === null ? 'Not yet' : formatSofiaDateTime(new Date(iso), 'en')
const day = (value: string | null | undefined): string =>
  value ? formatDay(value, 'en', { withYear: true }) : '—'

type Editing =
  | { readonly kind: 'new' }
  | { readonly kind: 'edit'; readonly guest: RegisterGuest }
  | null

const guestColumns: ReadonlyArray<Column<GuestView>> = [
  {
    id: 'name',
    header: 'Guest',
    isRowHeader: true,
    cell: (g) => (
      <>
        {g.purged ? 'Erased' : (g.maskedName ?? 'No name yet')}
        {g.isLead ? <span className="guests__lead"> lead</span> : null}
      </>
    ),
  },
  {
    id: 'status',
    header: 'Status',
    cell: (g) => (g.status === 'confirmed' ? 'Saved' : 'Draft'),
  },
  {
    id: 'group',
    header: 'Citizenship',
    cell: (g) =>
      `${g.citizenshipGroup ? (GROUPS[g.citizenshipGroup] ?? g.citizenshipGroup) : '—'}${g.isMinor ? ', under 18' : ''}`,
  },
  {
    id: 'dates',
    header: 'Own dates',
    cell: (g) =>
      g.arrivalOn || g.departureOn
        ? `${day(g.arrivalOn)} – ${day(g.departureOn)}`
        : 'The stay’s',
  },
  {
    id: 'entry',
    header: 'Entered',
    cell: (g) => ENTRY[g.entryMethod] ?? g.entryMethod,
  },
]

function registerColumns(
  onEdit: (guest: RegisterGuest) => void,
): ReadonlyArray<Column<RegisterGuest>> {
  const field = (
    g: RegisterGuest,
    name: keyof NonNullable<RegisterGuest['identity']>,
  ) => {
    const value = g.identity?.[name]
    return typeof value === 'string' && value !== '' ? value : '—'
  }
  return [
    {
      id: 'name',
      header: 'Name',
      isRowHeader: true,
      cell: (g) =>
        g.identity === null
          ? 'Erased'
          : [field(g, 'firstName'), g.identity.middleName, field(g, 'lastName')]
              .filter(Boolean)
              .join(' '),
    },
    { id: 'birth', header: 'Born', cell: (g) => day(g.identity?.birthDate) },
    { id: 'sex', header: 'Sex', cell: (g) => field(g, 'sex') },
    {
      id: 'citizenship',
      header: 'Citizenship',
      cell: (g) => field(g, 'citizenship'),
    },
    { id: 'egn', header: 'ЕГН', cell: (g) => field(g, 'egn') },
    {
      id: 'document',
      header: 'Document',
      cell: (g) =>
        g.identity?.documentType
          ? `${DOCUMENTS[g.identity.documentType] ?? g.identity.documentType} ${field(g, 'documentNumber')} (${field(g, 'documentCountry')})`
          : '—',
    },
    {
      id: 'issued',
      header: 'Date of issue',
      cell: (g) => day(g.identity?.documentIssuedOn),
    },
    {
      id: 'edit',
      header: 'Correct',
      cell: (g) =>
        g.identity === null ? null : (
          <Button size="sm" variant="quiet" onClick={() => onEdit(g)}>
            Correct
          </Button>
        ),
    },
  ]
}

function CheckInFacts({ detail }: { readonly detail: StayDetail }) {
  const { checkIn } = detail
  return (
    <FactList
      facts={[
        {
          term: 'Check-in',
          value: CHECK_IN_WORDS[detail.statuses.checkIn.value],
        },
        {
          term: 'Guests saved',
          value: `${detail.guestCounts.confirmed} of ${detail.guestCounts.booked} booked`,
        },
        {
          term: 'House rules',
          value: checkIn?.houseRulesAcceptedAt
            ? `Version ${checkIn.houseRulesVersion ?? '?'} accepted ${when(checkIn.houseRulesAcceptedAt)}`
            : 'Not accepted',
        },
        {
          term: 'Privacy notice',
          value: checkIn?.privacyConfirmedAt
            ? `Confirmed ${when(checkIn.privacyConfirmedAt)}`
            : 'Not confirmed',
        },
        ...(checkIn?.completedAt
          ? [
              {
                term: 'Completed',
                value: `${when(checkIn.completedAt)} by ${checkIn.completedBy === 'owner' ? 'you' : 'the guest'}`,
              },
            ]
          : []),
        ...(checkIn?.releasedAt
          ? [
              {
                term: 'Released',
                value: `${when(checkIn.releasedAt)}${checkIn.releasedNote ? `: ${checkIn.releasedNote}` : ''}`,
              },
            ]
          : []),
      ]}
    />
  )
}

interface ReleaseAccessProps {
  readonly stayId: string
  /** The section's action: its answer is shown by the section, which stays on screen once the button is gone. */
  readonly action: AdminAction
}

function ReleaseAccess({ stayId, action }: ReleaseAccessProps) {
  const [isOpen, setIsOpen] = useState(false)
  const release = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const note = new FormData(event.currentTarget).get('note')
    setIsOpen(false)
    await action.run('release', () =>
      releaseAccessFn({
        data: {
          stayId,
          note: typeof note === 'string' && note.trim() !== '' ? note : null,
        },
      }),
    )
  }
  return (
    <>
      <Button
        variant="secondary"
        icon="key"
        isLoading={action.busy === 'release'}
        onClick={() => setIsOpen(true)}
      >
        Release access
      </Button>
      <Dialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title="Release access without check-in?"
        description="For a guest who will not check in online: the door code is made as if check-in were done. Take the ЕСТИ details on arrival and enter the guests here."
      >
        <form onSubmit={release} className="stay-dialog-form">
          <TextField
            label="Note for yourself (optional)"
            name="note"
            maxLength={500}
            autoComplete="off"
          />
          <Cluster gap="sm" justify="end">
            <Button variant="quiet" onClick={() => setIsOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Release access
            </Button>
          </Cluster>
        </form>
      </Dialog>
    </>
  )
}

export function GuestsSection({ detail }: { readonly detail: StayDetail }) {
  const action = useAdminAction({ refresh: true })
  const [register, setRegister] = useState<readonly RegisterGuest[] | null>(
    null,
  )
  const [isAskingToView, setIsAskingToView] = useState(false)
  const [editing, setEditing] = useState<Editing>(null)
  const [saved, setSaved] = useState(false)
  const stayId = detail.stay.id
  const hasLead = detail.guests.some((g) => g.isLead)

  const viewRegister = async () => {
    setIsAskingToView(false)
    await action.run('register', async (): Promise<ActionResult> => {
      const answer = await viewStayRegister({ data: { stayId } })
      if (answer.kind === 'not_found')
        return { ok: false, message: 'This stay no longer exists.' }
      setRegister(answer.guests)
      return { ok: true, message: 'Your view of the register is logged.' }
    })
  }

  const finishEditing = () => {
    setEditing(null)
    setSaved(true)
    // The register shown is from before the change: hide it so stale values are not read as current.
    setRegister(null)
  }

  return (
    <Card
      as="section"
      tone="sheet"
      title="Check-in and guests"
      titleLevel={2}
      kicker="ЕСТИ register"
    >
      <Stack gap="md">
        <CheckInFacts detail={detail} />
        {detail.estiReview ? (
          <EstiStayReview
            item={{
              ...detail.estiReview,
              apartmentCode: detail.stay.apartmentCode,
            }}
            onStay
          />
        ) : null}
        {detail.can.release ? (
          <ReleaseAccess stayId={stayId} action={action} />
        ) : null}
        <DataTable
          caption="Guests (ID fields hidden)"
          columns={guestColumns}
          rows={detail.guests}
          getRowKey={(g) => g.id}
          empty={
            <Text tone="soft">
              {detail.estiReview?.confirmedAt
                ? 'Guest details were entered directly in ЕСТИ.'
                : 'No guests entered yet.'}
            </Text>
          }
        />
        <Cluster gap="sm">
          {detail.guests.length > 0 ? (
            <Button
              variant="secondary"
              icon="ledger"
              isLoading={action.busy === 'register'}
              onClick={() => setIsAskingToView(true)}
            >
              {register ? 'Read the register again' : 'Show the register'}
            </Button>
          ) : null}
          {register ? (
            <Button variant="quiet" onClick={() => setRegister(null)}>
              Hide the register
            </Button>
          ) : null}
          {detail.can.enterGuest && editing === null ? (
            <Button
              variant="secondary"
              icon="person"
              onClick={() => {
                setSaved(false)
                setEditing({ kind: 'new' })
              }}
            >
              Enter a guest
            </Button>
          ) : null}
        </Cluster>
        <ActionAnswer line={action.line} />
        {saved ? (
          <Notice tone="success" announce="polite">
            Guest saved.
          </Notice>
        ) : null}
        {register ? (
          <section aria-labelledby="register-heading" className="register">
            <Heading level={3} size="sm" id="register-heading">
              Register
            </Heading>
            <DataTable
              caption="Every ID field, with the date of issue"
              columns={registerColumns((guest) => {
                setSaved(false)
                setEditing({ kind: 'edit', guest })
              })}
              rows={register}
              getRowKey={(g) => g.id}
            />
          </section>
        ) : null}
        {editing ? (
          <section
            aria-labelledby="guest-form-heading"
            className="guest-form__frame"
          >
            <Heading level={3} size="sm" id="guest-form-heading">
              {editing.kind === 'new' ? 'Enter a guest' : 'Correct the guest'}
            </Heading>
            <GuestForm
              key={editing.kind === 'edit' ? editing.guest.id : 'new'}
              stayId={stayId}
              guest={editing.kind === 'edit' ? editing.guest : undefined}
              suggestLead={!hasLead}
              onDone={finishEditing}
              onCancel={() => setEditing(null)}
            />
          </section>
        ) : null}
      </Stack>
      <Dialog
        isOpen={isAskingToView}
        onClose={() => setIsAskingToView(false)}
        title="Show every ID field?"
        description="The register shows each guest’s document and ЕГН. Each view is written to the audit log."
        actions={
          <>
            <Button variant="quiet" onClick={() => setIsAskingToView(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={viewRegister}>
              Show the register
            </Button>
          </>
        }
      />
    </Card>
  )
}
