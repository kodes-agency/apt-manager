import {
  Card,
  Cluster,
  DataTable,
  EmptyState,
  FactList,
  StatusPill,
  formatDay,
} from '#/ui'
import type { Column, StatusTone } from '#/ui'
import { GallerySection, Specimen } from './Specimen'

interface StayRow {
  readonly id: string
  readonly guest: string
  readonly apartment: string
  readonly arrival: string
  readonly nights: number
  readonly link: readonly [StatusTone, string]
  readonly checkIn: readonly [StatusTone, string]
  readonly doorCode: readonly [StatusTone, string]
  readonly esti: readonly [StatusTone, string]
  readonly needsAttention?: string
}

const STAYS: ReadonlyArray<StayRow> = [
  {
    id: 'a1',
    guest: 'Maria Ivanova',
    apartment: 'Apt 1',
    arrival: '2026-12-11',
    nights: 3,
    link: ['done', 'Opened'],
    checkIn: ['done', 'Complete'],
    doorCode: ['done', 'Confirmed'],
    esti: ['progress', 'Ready'],
  },
  {
    id: 'a2',
    guest: 'Jonas Müller',
    apartment: 'Apt 2',
    arrival: '2026-12-12',
    nights: 5,
    link: ['progress', 'Written'],
    checkIn: ['progress', 'Guests missing'],
    doorCode: ['waiting', 'Not due'],
    esti: ['waiting', 'Waiting for check-in'],
    needsAttention: 'Link not opened',
  },
  {
    id: 'a3',
    guest: 'Zofia Wiśniewska',
    apartment: '—',
    arrival: '2026-12-13',
    nights: 2,
    link: ['done', 'Opened'],
    checkIn: ['waiting', 'Not started'],
    doorCode: ['problem', 'Failed'],
    esti: ['waiting', 'Waiting for an apartment'],
    needsAttention: 'No apartment',
  },
]

const pill =
  (kind: 'link' | 'checkIn' | 'doorCode' | 'esti') => (row: StayRow) => (
    <StatusPill kind={kind} tone={row[kind][0]}>
      {row[kind][1]}
    </StatusPill>
  )

const COLUMNS: ReadonlyArray<Column<StayRow>> = [
  {
    id: 'guest',
    header: 'Guest',
    isRowHeader: true,
    cell: (row) => (
      <span className="ui-stack ui-gap-2xs">
        <span>{row.guest}</span>
        {row.needsAttention ? (
          <span>
            <StatusPill kind="attention">{row.needsAttention}</StatusPill>
          </span>
        ) : null}
      </span>
    ),
  },
  { id: 'apartment', header: 'Apartment', cell: (row) => row.apartment },
  {
    id: 'arrival',
    header: 'Arrival',
    cell: (row) => formatDay(row.arrival, 'en'),
  },
  { id: 'nights', header: 'Nights', align: 'end', cell: (row) => row.nights },
  { id: 'link', header: 'Link', cell: pill('link') },
  { id: 'checkIn', header: 'Check-in', cell: pill('checkIn') },
  { id: 'doorCode', header: 'Door code', cell: pill('doorCode') },
  { id: 'esti', header: 'ЕСТИ', cell: pill('esti') },
]

export function LedgerSection() {
  return (
    <GallerySection title="Admin pages" kicker="The ledger">
      <Specimen name="Summary facts (grid)">
        <FactList
          layout="grid"
          facts={[
            { term: 'Arriving this week', value: 7 },
            { term: 'Needs attention', value: 2 },
            { term: 'ЕСТИ rows waiting', value: 4 },
            { term: 'Last Beds24 pull', value: '14:02' },
          ]}
        />
      </Specimen>
      <Specimen name="Status pills: the four statuses in each tone, and needs attention">
        <Cluster gap="xs">
          <StatusPill kind="link" tone="waiting">
            Not created
          </StatusPill>
          <StatusPill kind="link" tone="progress">
            Written to Beds24
          </StatusPill>
          <StatusPill kind="checkIn" tone="done">
            Complete
          </StatusPill>
          <StatusPill kind="doorCode" tone="problem">
            Revoke unverified
          </StatusPill>
          <StatusPill kind="esti" tone="progress" showKind>
            Correction due
          </StatusPill>
          <StatusPill kind="attention" />
          <StatusPill kind="attention">Held code overlaps</StatusPill>
        </Cluster>
      </Specimen>
      <Specimen name="Table: rows become cards in a narrow container">
        <DataTable
          caption="Upcoming stays"
          columns={COLUMNS}
          rows={STAYS}
          getRowKey={(row) => row.id}
        />
      </Specimen>
      <Specimen name="Table with no rows, and an inset card">
        <div className="gallery-languages">
          <DataTable
            caption="Open alerts"
            columns={COLUMNS}
            rows={[]}
            getRowKey={(row) => row.id}
            empty={
              <EmptyState title="No open alerts" titleLevel={3}>
                Urgent alerts also go to Telegram.
              </EmptyState>
            }
          />
          <Card tone="inset" title="Stay facts" titleLevel={3}>
            <FactList
              layout="stacked"
              facts={[
                { term: 'Beds24 booking', value: '84 120 551' },
                { term: 'Channel', value: 'Booking.com' },
                { term: 'Address', value: 'ul. Tsar Simeon 12, Sofia' },
              ]}
            />
          </Card>
        </div>
      </Specimen>
    </GallerySection>
  )
}
