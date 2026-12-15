// ЕСТИ: rows waiting per apartment with the CSV export, the batches to mark submitted or discard, the corrections
// due, and the batch history. The page carries counts, dates and masked names; the file with the guests' data is saved by
// the browser and never shown. Rows and corrections name the guest by first name and initial only (as on the stay
// page), so the owner can find the entry in the portal.
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { getEstiPage } from '#/server/admin/esti'
import { Button, Heading, Lede, Notice, Stack } from '#/ui'
import { EstiApartments } from './-ops/EstiApartments'
import { BatchHistory, OpenBatches } from './-ops/EstiBatches'
import { EstiGuests } from './-ops/EstiGuests'
import { EstiStayReviews } from './-ops/EstiStayReview'
import { EstiCorrections } from './-ops/EstiCorrections'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

export const Route = createFileRoute('/admin/esti')({
  loader: () => getEstiPage(),
  // The loader plans the registration rows (a write): never on a hover, only when the owner opens the page.
  preload: false,
  head: () => ({ meta: [{ title: 'ЕСТИ · admin' }] }),
  component: Esti,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function NotChecked() {
  const router = useRouter()
  return (
    <Notice tone="warning" title="Not checked" announce="none">
      <Stack gap="sm">
        <span>The export is busy. Try again in a moment.</span>
        <div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void router.invalidate()}
          >
            Try again
          </Button>
        </div>
      </Stack>
    </Notice>
  )
}

function Esti() {
  const view = Route.useLoaderData()
  // Keep the receipt and undo in view after the last missing stay is confirmed.
  const noRows =
    !view.guests.length && !view.openBatches.length && !view.corrections.length
  const receipts = <EstiStayReviews items={view.confirmedInPortal} confirmed />
  return (
    <Stack gap="xl">
      <Stack as="section" gap="md" labelledBy="esti-heading">
        <Heading level={1} id="esti-heading" kicker="Guest register">
          ЕСТИ
        </Heading>
        <Lede>
          Export a file for each apartment, upload it in the ЕСТИ portal, then
          mark the batch submitted.
        </Lede>
        <EstiStayReviews items={view.missingGuests} />
        {noRows ? receipts : null}
        <Notice tone="info" announce="none">
          The file holds the guests' ID data as plain text. Upload it, then
          delete it from your device, including the Recently Deleted folder.
        </Notice>
        {view.busy ? null : <EstiApartments apartments={view.apartments} />}
      </Stack>
      {view.busy ? <NotChecked /> : null}
      <EstiGuests guests={view.guests} />
      <OpenBatches batches={view.openBatches} />
      {view.busy ? null : (
        <EstiCorrections
          corrections={view.corrections}
          correctionsInCsv={view.correctionsInCsv}
        />
      )}
      {noRows ? null : receipts}
      <BatchHistory batches={view.history} />
    </Stack>
  )
}
