// The state of the block list: which block is being edited or asked about, the move and delete calls, and keeping the
// focus on the moved block's button after the list reloads.
import { useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { deleteBlockFn, moveBlockFn } from '#/server/admin/guides'
import type { EditorBlock } from '#/server/admin/guides-work'
import { useAdminAction } from '../-shared/use-admin-action'

export type Direction = 'up' | 'down'

type Focus = { readonly blockId: string; readonly direction: Direction }

export const moveButtonId = (blockId: string, direction: Direction) =>
  `move-${direction}-${blockId}`

export function useBlockActions(
  guideId: string,
  blocks: readonly EditorBlock[],
) {
  const router = useRouter()
  const { isBusy, line, run } = useAdminAction()
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [deleting, setDeleting] = useState<EditorBlock | null>(null)
  const [focus, setFocus] = useState<Focus | null>(null)

  // A refresh can remove the open form (deleted in another tab, or unreadable).
  // In that case there is no Cancel button left to release the other controls.
  useEffect(() => {
    if (
      editing &&
      editing !== 'new' &&
      !blocks.some((b) => b.id === editing && b.content !== null)
    )
      setEditing(null)
  }, [blocks, editing])

  // After a move, the moved block's button keeps the focus (the other one when it reached the top or the bottom).
  useEffect(() => {
    if (focus === null || isBusy) return
    const wanted = document.getElementById(
      moveButtonId(focus.blockId, focus.direction),
    )
    const other = document.getElementById(
      moveButtonId(focus.blockId, focus.direction === 'up' ? 'down' : 'up'),
    )
    const target =
      wanted instanceof HTMLButtonElement && !wanted.disabled ? wanted : other
    target?.focus()
    setFocus(null)
  }, [focus, blocks, isBusy])

  const move = (block: EditorBlock, direction: Direction, place: number) =>
    run(async () => {
      const moved = await moveBlockFn({
        data: { guideId, blockId: block.id, direction },
      })
      if (!moved.ok)
        return { tone: 'danger', text: 'This block no longer exists.' }
      await router.invalidate()
      setFocus({ blockId: block.id, direction })
      if (!moved.moved)
        return {
          tone: 'success',
          text: `Not moved: the block is already at the ${direction === 'up' ? 'top' : 'bottom'}.`,
        }
      const to = direction === 'up' ? place - 1 : place + 1
      return { tone: 'success', text: `Block moved to place ${to}.` }
    })

  const remove = (block: EditorBlock) =>
    run(async () => {
      setDeleting(null)
      const removed = await deleteBlockFn({
        data: { guideId, blockId: block.id },
      })
      if (!removed.ok)
        return {
          tone: 'danger',
          text:
            removed.kind === 'last_block'
              ? 'This is the last block a guest can see. Take the guide back to draft first, then delete it.'
              : 'This block no longer exists.',
        }
      await router.invalidate()
      return { tone: 'success', text: 'Block deleted.' }
    })

  return {
    isBusy,
    line,
    editing,
    setEditing,
    deleting,
    setDeleting,
    move,
    remove,
  }
}
