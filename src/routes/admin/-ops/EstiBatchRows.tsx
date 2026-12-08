// The rows of one batch, behind a disclosure: whose entry each row is (first name and initial, as on the stay page),
// what it does, and the id the ЕСТИ portal shows for it (architecture 7.4 step 6). The owner pastes that id here once
// the file is uploaded; the corrections list then shows it, so a correction made by hand finds the right entry.
import { useRouter } from '@tanstack/react-router'
import type { SubmitEvent } from 'react'
import { setEstiIdFn } from '#/server/admin/esti'
import type { BatchItem, BatchRowItem } from '#/server/admin/esti-work'
import { Button, TextField } from '#/ui'
import { ActionStatus, useAction } from './use-action'

const ACTION_WORDS: Readonly<Record<BatchRowItem['action'], string>> = {
  NEW: 'new entry',
  UPD: 'update',
  DEL: 'removal',
}

const REFUSALS: Readonly<Record<string, string>> = {
  invalid:
    'Use the id as ЕСТИ shows it: letters, digits and . _ / - only, starting with a letter or digit.',
  not_found: 'This row no longer exists.',
  not_reported: 'This row was put back to waiting, so it has no ЕСТИ id.',
}

function RowIdForm({ row }: { readonly row: BatchRowItem }) {
  const router = useRouter()
  const { isBusy, result, run } = useAction()
  const name = row.guestName ?? 'a guest whose data is erased'
  const save = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get('estiId')
    void run(async () => {
      const outcome = await setEstiIdFn({
        data: {
          registrationId: row.registrationId,
          value: typeof value === 'string' ? value : '',
        },
      })
      if (!outcome.ok)
        return {
          tone: 'danger',
          text: REFUSALS[outcome.reason] ?? 'Nothing was saved.',
        }
      await router.invalidate()
      return { tone: 'success', text: 'ЕСТИ id saved.' }
    })
  }
  return (
    <li className="ops-batch-row">
      <p className="ops-batch-row__who">
        {name}{' '}
        <span className="ops-batch-row__what">
          · {ACTION_WORDS[row.action]}
        </span>
      </p>
      <form className="ops-batch-row__form" onSubmit={save}>
        <TextField
          label={`ЕСТИ id of ${name}`}
          hint="Leave empty to remove a stored id."
          name="estiId"
          width="short"
          maxLength={64}
          autoComplete="off"
          spellCheck={false}
          defaultValue={row.estiRegistrationId ?? ''}
        />
        <Button type="submit" variant="secondary" size="sm" isLoading={isBusy}>
          Save id
        </Button>
      </form>
      <ActionStatus result={result} />
    </li>
  )
}

/** The row count, and the rows with their ЕСТИ ids when the batch has any. */
export function BatchRows({ batch }: { readonly batch: BatchItem }) {
  if (batch.rows.length === 0) return <>{batch.rowCount}</>
  return (
    <details className="ops-batch-rows">
      <summary>
        {batch.rowCount} {batch.rowCount === 1 ? 'row' : 'rows'} · ЕСТИ ids
      </summary>
      <ul className="ops-batch-rows__list">
        {batch.rows.map((row) => (
          <RowIdForm key={row.registrationId} row={row} />
        ))}
      </ul>
    </details>
  )
}
