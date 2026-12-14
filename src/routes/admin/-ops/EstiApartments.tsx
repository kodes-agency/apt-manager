// Rows waiting per apartment (only those the export would carry now) and the export button. The file is saved by the browser and never shown on the page.
import { useRouter } from '@tanstack/react-router'
import { exportEstiFn } from '#/server/admin/esti'
import type { ApartmentRows, ExportOutcome } from '#/server/admin/esti-work'
import { Button, Card, Cluster, FactList, Notice, Text } from '#/ui'
import { ESTI_BUSY } from './esti-refusals'
import { saveTextFile } from './save-text-file'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'
import type { ActionLine } from '../-shared/action-line'

const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`

export function describeExport(outcome: ExportOutcome): ActionLine {
  switch (outcome.kind) {
    case 'file': {
      const blocked =
        outcome.blocked > 0
          ? ` ${plural(outcome.blocked, 'guest')} still blocked. Check the guest list below.`
          : ''
      const more =
        outcome.moreFiles > 0
          ? ` ${plural(outcome.moreFiles, 'more file')} waiting at another place: export again.`
          : ''
      return {
        tone: 'success',
        text: `Saved ${outcome.filename}: ${plural(outcome.rowCount, 'row')} (${outcome.newRows} new, ${outcome.updRows} updated, ${outcome.delRows} removed). Upload it in the ЕСТИ portal, then mark the batch submitted below.${more}${blocked}`,
      }
    }
    case 'blocked':
      return {
        tone: 'danger',
        text: `No file made. ${plural(outcome.blocked, 'guest')} blocked. Check the guest list below.`,
      }
    case 'nothing_to_export': {
      const waiting =
        outcome.waitingForArrival > 0
          ? ` ${plural(outcome.waitingForArrival, 'row')} wait for the guests' arrival day.`
          : ''
      const corrections =
        outcome.correctionsDue > 0
          ? ` ${plural(outcome.correctionsDue, 'correction')} to do by hand, listed below.`
          : ''
      return {
        tone: 'success',
        text: `Nothing to export for this apartment.${waiting}${corrections}`,
      }
    }
    case 'refused':
      return {
        tone: 'danger',
        text: `The file was not made (${outcome.detail}). Nothing was marked exported.`,
      }
    case 'conflict':
      return {
        tone: 'danger',
        text: 'The rows changed while the file was made. Nothing was exported: try again.',
      }
    case 'apartment_not_found':
      return { tone: 'danger', text: 'This apartment is not known.' }
    case 'busy':
      return { tone: 'danger', text: ESTI_BUSY }
  }
}

function ApartmentCard({ apartment }: { readonly apartment: ApartmentRows }) {
  const router = useRouter()
  const { isBusy, line, run } = useAdminAction()
  const total =
    apartment.waitingNew + apartment.waitingUpd + apartment.waitingDel
  const exportFile = () =>
    run(async () => {
      const outcome = await exportEstiFn({
        data: { apartmentId: apartment.id },
      })
      if (outcome.kind === 'file') saveTextFile(outcome.filename, outcome.body)
      await router.invalidate()
      return describeExport(outcome)
    })
  return (
    <Card as="article" title={`Apartment ${apartment.code}`} titleLevel={3}>
      <FactList
        layout="grid"
        facts={[
          { term: 'New guests waiting', value: apartment.waitingNew },
          { term: 'Updates waiting', value: apartment.waitingUpd },
          { term: 'Removals waiting', value: apartment.waitingDel },
        ]}
      />
      {apartment.waitingForArrival > 0 ? (
        <Text tone="soft" size="sm">
          {plural(apartment.waitingForArrival, 'more row')} wait for the guests'
          arrival day; the export takes them from that day.
        </Text>
      ) : null}
      {apartment.blocked > 0 ? (
        <Notice tone="warning" announce="none">
          {plural(apartment.blocked, 'guest')} blocked. Check the guest list
          below.
        </Notice>
      ) : null}
      {!apartment.hasPlaceId || !apartment.hasPrice ? (
        <Text size="sm">
          Set the{' '}
          {[
            !apartment.hasPlaceId && 'ЕСТИ place ID',
            !apartment.hasPrice && 'average night price',
          ]
            .filter(Boolean)
            .join(' and ')}{' '}
          in <a href="/admin/settings">Settings</a>.
        </Text>
      ) : null}
      <Cluster>
        <Button
          variant="primary"
          isLoading={isBusy}
          disabled={!apartment.hasPlaceId && total === 0}
          onClick={exportFile}
        >
          {total === 0 ? 'Export CSV' : `Export CSV (${total} waiting)`}
        </Button>
      </Cluster>
      <ActionStatus line={line} />
    </Card>
  )
}

export function EstiApartments({
  apartments,
}: {
  readonly apartments: readonly ApartmentRows[]
}) {
  return (
    <div className="ops-grid-2">
      {apartments.map((apartment) => (
        <ApartmentCard key={apartment.id} apartment={apartment} />
      ))}
    </div>
  )
}
