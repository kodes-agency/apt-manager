// The door codes section's actions: fetching the ready chat message, revoking one code and making a new one, each
// asked first in a dialog. Which dialog is open and the fetched message live here with the action they belong to.
import { useState } from 'react'
import type { ActionResult } from '#/server/admin/action-result'
import { newDoorCodeFn, revokeNowFn } from '#/server/admin/stay-actions'
import { getStayCodeMessage } from '#/server/admin/stays'
import type { GrantView } from '#/server/admin/stays-work'
import { useAdminAction } from '../-shared/use-admin-action'

export type CodeMessage = { readonly en: string; readonly bg: string }

export function useDoorCodeActions(stayId: string) {
  const action = useAdminAction({ refresh: true })
  const [revoking, setRevoking] = useState<GrantView | null>(null)
  const [isNewOpen, setIsNewOpen] = useState(false)
  const [message, setMessage] = useState<CodeMessage | null>(null)

  const showMessage = () =>
    action.run('message', async (): Promise<ActionResult> => {
      const answer = await getStayCodeMessage({ data: { stayId } })
      if (answer.kind === 'no_code') {
        setMessage(null)
        return { ok: false, message: 'There is no confirmed code to send yet.' }
      }
      setMessage(answer.message)
      return {
        ok: true,
        message:
          'Send this in the platform chat. It holds the door code: do not paste it anywhere else.',
      }
    })

  const revoke = async () => {
    const grant = revoking
    setRevoking(null)
    if (grant === null) return
    await action.run(`revoke-${grant.id}`, () =>
      revokeNowFn({ data: { stayId, grantId: grant.id } }),
    )
  }

  const renew = async () => {
    setIsNewOpen(false)
    setMessage(null)
    await action.run('new', () => newDoorCodeFn({ data: { stayId } }))
  }

  return {
    action,
    revoking,
    setRevoking,
    isNewOpen,
    setIsNewOpen,
    message,
    showMessage,
    revoke,
    renew,
  }
}
