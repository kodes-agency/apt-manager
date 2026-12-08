// Batches: the ones waiting for the owner (uploaded in the portal? then "Mark submitted"; not uploaded? "Discard"),
// and the history. Discarding sends the rows back to waiting, so it asks first. Each batch opens to its rows, where the
// owner stores the id ЕСТИ shows for each entry (EstiBatchRows.tsx).
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { discardBatchFn, markBatchSubmittedFn } from '#/server/admin/esti'
import type { BatchItem } from '#/server/admin/esti-work'
import {
  Button,
  Cluster,
  DataTable,
  Dialog,
  EmptyState,
  Heading,
  Stack,
  StatusPill,
  Text,
  formatSofiaDateTime,
} from '#/ui'
import { BatchRows } from './EstiBatchRows'
import { ActionStatus, useAction } from './use-action'

const REASONS: Readonly<Record<string, string>> = {
  already_submitted: 'This batch was already marked submitted.',
  discarded: 'This batch was already discarded.',
  not_found: 'This batch no longer exists.',
}

const when = (iso: string | null): string =>
  iso === null ? '' : formatSofiaDateTime(new Date(iso), 'en')

function BatchActions({ batch }: { readonly batch: BatchItem }) {
  const router = useRouter()
  const { isBusy, result, run } = useAction()
  const [isAsking, setIsAsking] = useState(false)
  const act = (
    call: typeof markBatchSubmittedFn | typeof discardBatchFn,
    done: string,
  ) =>
    run(async () => {
      const outcome = await call({ data: { batchId: batch.id } })
      await router.invalidate()
      return outcome.ok
        ? { tone: 'success', text: done }
        : {
            tone: 'danger',
            text: REASONS[outcome.reason] ?? 'The batch was not changed.',
          }
    })
  return (
    <Stack gap="xs">
      <Cluster gap="xs">
        <Button
          variant="primary"
          size="sm"
          isLoading={isBusy}
          onClick={() => act(markBatchSubmittedFn, 'Marked submitted.')}
        >
          Mark submitted
        </Button>
        <Button
          variant="quiet"
          size="sm"
          disabled={isBusy}
          onClick={() => setIsAsking(true)}
        >
          Discard
        </Button>
      </Cluster>
      <ActionStatus result={result} />
      <Dialog
        isOpen={isAsking}
        onClose={() => setIsAsking(false)}
        title="Discard this batch?"
        description="Use this when the file was not uploaded. Its rows go back to waiting and the next export carries them."
        tone="danger"
        actions={
          <>
            <Button variant="quiet" onClick={() => setIsAsking(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setIsAsking(false)
                void act(
                  discardBatchFn,
                  'Discarded. Its rows are waiting again.',
                )
              }}
            >
              Discard batch
            </Button>
          </>
        }
      />
    </Stack>
  )
}

export function OpenBatches({
  batches,
}: {
  readonly batches: readonly BatchItem[]
}) {
  return (
    <Stack as="section" gap="md" labelledBy="open-batches-heading">
      <Heading level={2} id="open-batches-heading">
        Waiting for you to upload
      </Heading>
      <Text tone="soft">
        Upload each file in the ЕСТИ portal, then mark its batch submitted.
      </Text>
      <DataTable
        caption="Exported batches not yet submitted"
        isCaptionHidden
        getRowKey={(batch) => batch.id}
        rows={batches}
        empty={
          <EmptyState title="No batch waiting" titleLevel={3}>
            Export a file above and it appears here.
          </EmptyState>
        }
        columns={[
          {
            id: 'apartment',
            header: 'Apartment',
            isRowHeader: true,
            cell: (batch) => batch.apartmentCode,
          },
          {
            id: 'rows',
            header: 'Rows',
            cell: (batch) => <BatchRows batch={batch} />,
          },
          {
            id: 'exported',
            header: 'Exported',
            cell: (batch) => when(batch.exportedAt),
          },
          {
            id: 'actions',
            header: 'Actions',
            cell: (batch) => <BatchActions batch={batch} />,
          },
        ]}
      />
    </Stack>
  )
}

export function BatchHistory({
  batches,
}: {
  readonly batches: readonly BatchItem[]
}) {
  return (
    <Stack as="section" gap="md" labelledBy="batch-history-heading">
      <Heading level={2} id="batch-history-heading">
        Batch history
      </Heading>
      <DataTable
        caption="Submitted and discarded batches"
        isCaptionHidden
        getRowKey={(batch) => batch.id}
        rows={batches}
        empty={
          <EmptyState title="No finished batches yet" titleLevel={3}>
            Submitted and discarded batches are listed here.
          </EmptyState>
        }
        columns={[
          {
            id: 'apartment',
            header: 'Apartment',
            isRowHeader: true,
            cell: (batch) => batch.apartmentCode,
          },
          {
            id: 'rows',
            header: 'Rows',
            cell: (batch) => <BatchRows batch={batch} />,
          },
          {
            id: 'state',
            header: 'Result',
            cell: (batch) => (
              <StatusPill
                kind="esti"
                tone={batch.state === 'submitted' ? 'done' : 'waiting'}
              >
                {batch.state === 'submitted' ? 'Submitted' : 'Discarded'}
              </StatusPill>
            ),
          },
          {
            id: 'at',
            header: 'When',
            cell: (batch) => when(batch.finishedAt),
          },
        ]}
      />
    </Stack>
  )
}
