// Batches: the ones waiting for the owner (uploaded in the portal? then "Mark submitted"; not uploaded? "Discard"),
// and the history. Discarding sends the rows back to waiting, so it asks first. Each batch opens to its rows, where the
// owner stores the id ЕСТИ shows for each entry (EstiBatchRows.tsx).
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import {
  discardBatchFn,
  markBatchSubmittedFn,
  undoSubmittedFn,
} from '#/server/admin/esti'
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
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'
import { BATCH_REFUSALS } from './esti-refusals'

const when = (iso: string | null): string =>
  iso === null ? '' : formatSofiaDateTime(new Date(iso), 'en')

const actions = {
  submit: {
    title: 'Mark this batch submitted?',
    confirm: 'Confirm submission',
    description:
      'Confirm that the ЕСТИ portal accepted this file. You can reopen the batch in Batch history.',
    call: markBatchSubmittedFn,
    done: 'Marked submitted.',
  },
  discard: {
    title: 'Discard this batch?',
    confirm: 'Discard batch',
    description:
      'Use this when the file was not uploaded. Its rows go back to waiting and the next export carries them.',
    call: discardBatchFn,
    done: 'Discarded. Its rows are waiting again.',
  },
  undo: {
    title: 'Reopen this batch?',
    confirm: 'Reopen batch',
    description:
      'This moves the batch back to waiting for upload. It changes only the app’s records. Any upload in the ЕСТИ portal stays in place.',
    call: undoSubmittedFn,
    done: 'Batch reopened.',
  },
}

function BatchActions({ batch }: { readonly batch: BatchItem }) {
  const router = useRouter()
  const { isBusy, line, run } = useAdminAction()
  const [choice, setChoice] = useState<keyof typeof actions | null>(null)
  const action = choice ? actions[choice] : null
  const confirm = () => {
    if (!action) return
    setChoice(null)
    void run(async () => {
      const outcome = await action.call({ data: { batchId: batch.id } })
      await router.invalidate()
      return outcome.ok
        ? { tone: 'success', text: action.done }
        : { tone: 'danger', text: BATCH_REFUSALS[outcome.reason] }
    })
  }
  return (
    <Stack gap="xs">
      <Cluster gap="xs">
        {batch.state === 'submitted' ? (
          <Button
            variant="quiet"
            size="sm"
            isLoading={isBusy}
            onClick={() => setChoice('undo')}
          >
            Undo submission
          </Button>
        ) : (
          <>
            <Button
              variant="primary"
              size="sm"
              isLoading={isBusy}
              onClick={() => setChoice('submit')}
            >
              Mark submitted
            </Button>
            <Button
              variant="quiet"
              size="sm"
              disabled={isBusy}
              onClick={() => setChoice('discard')}
            >
              Discard
            </Button>
          </>
        )}
      </Cluster>
      <ActionStatus line={line} />
      <Dialog
        isOpen={action !== null}
        onClose={() => setChoice(null)}
        title={action?.title}
        description={action?.description}
        tone={choice === 'discard' ? 'danger' : 'default'}
        actions={
          <>
            <Button variant="quiet" onClick={() => setChoice(null)}>
              Cancel
            </Button>
            <Button
              variant={choice === 'discard' ? 'danger' : 'primary'}
              onClick={confirm}
            >
              {action?.confirm}
            </Button>
          </>
        }
      >
        <Text>
          Apartment {batch.apartmentCode} · {batch.rowCount}{' '}
          {batch.rowCount === 1 ? 'row' : 'rows'} · Exported{' '}
          {when(batch.exportedAt)}
        </Text>
      </Dialog>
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
          {
            id: 'actions',
            header: 'Actions',
            cell: (batch) =>
              batch.state === 'submitted' ? (
                <BatchActions batch={batch} />
              ) : null,
          },
        ]}
      />
    </Stack>
  )
}
