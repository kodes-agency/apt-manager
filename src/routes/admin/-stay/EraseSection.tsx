// "Erase guest data now" (decision 101): the owner's short procedure for an erasure request, and the action behind a
// danger dialog that needs the word typed. The flow keeps the ID fields while the ЕСТИ register duty lasts and
// erases the rest (house-rules record, problem reports); past retention it erases everything personal.
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { eraseGuestDataFn } from '#/server/admin/stay-actions'
import { Button, Card, Cluster, Dialog, Stack, TextField } from '#/ui'
import { useAdminAction } from '../-shared/use-admin-action'
import { ActionAnswer } from './ActionAnswer'

/** Must match ERASE_CONFIRMATION in src/server/admin/stay-guest-work.ts (the server checks it again). */
const CONFIRM_WORD = 'ERASE'

export function EraseSection({ stayId }: { readonly stayId: string }) {
  const action = useAdminAction({ refresh: true })
  const [isOpen, setIsOpen] = useState(false)
  const [typed, setTyped] = useState('')

  const erase = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setIsOpen(false)
    await action.run('erase', () =>
      eraseGuestDataFn({ data: { stayId, confirmation: typed } }),
    )
    setTyped('')
  }

  return (
    <Card
      as="section"
      tone="inset"
      title="Erase guest data"
      titleLevel={2}
      kicker="Erasure request"
    >
      <Stack gap="sm">
        <ol className="erase__steps">
          <li>
            Check that the request comes from the guest: through the platform
            chat, or the email on the booking.
          </li>
          <li>
            Press “Erase guest data now”. It erases the house-rules record and
            problem reports at once.
          </li>
          <li>
            Tell the guest what was erased, and that Bulgarian law (the ЕСТИ
            register) makes us keep the ID details until two years after
            check-out; they are deleted automatically then.
          </li>
          <li>
            Beds24 and the booking platform keep their own copy (booking, chat
            with the door code): point the guest to them.
          </li>
          <li>
            Answer within one month and note the date of the request and of your
            answer.
          </li>
        </ol>
        <Cluster gap="sm">
          <Button
            variant="danger"
            isLoading={action.busy === 'erase'}
            onClick={() => setIsOpen(true)}
          >
            Erase guest data now
          </Button>
        </Cluster>
        <ActionAnswer line={action.line} />
      </Stack>
      <Dialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        tone="danger"
        title="Erase this stay’s guest data?"
        description="This cannot be undone. It is written to the audit log."
      >
        <form onSubmit={erase} className="stay-dialog-form">
          <TextField
            label={`Type ${CONFIRM_WORD} to confirm`}
            name="confirmation"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={typed}
            onChange={(event) => setTyped(event.currentTarget.value)}
            required
          />
          <Cluster gap="sm" justify="end">
            <Button variant="quiet" onClick={() => setIsOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              disabled={typed.trim() !== CONFIRM_WORD}
            >
              Erase now
            </Button>
          </Cluster>
        </form>
      </Dialog>
    </Card>
  )
}
