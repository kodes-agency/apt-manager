// The guide's blocks in order, each with move up / move down (buttons, so the keyboard and screen readers can reorder
// too; focus stays on the moved block), edit and delete (asked first in an in-page dialog), and "Add a block".
import { useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { deleteBlockFn, moveBlockFn } from '#/server/admin/guides'
import type { EditorBlock } from '#/server/admin/guides-work'
import { Button, Card, Cluster, Dialog, EmptyState, Stack, Text } from '#/ui'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'
import { BlockForm } from './BlockForm'
import { blockSummary } from './block-form'
import { BLOCK_TYPE_NAMES, EDITABLE_TYPES } from './labels'

interface Props {
  readonly guideId: string
  readonly blocks: readonly EditorBlock[]
}

type Focus = { readonly blockId: string; readonly direction: 'up' | 'down' }

const moveButtonId = (blockId: string, direction: 'up' | 'down') =>
  `move-${direction}-${blockId}`

function typeName(type: string): string {
  return EDITABLE_TYPES.find((t) => t === type)
    ? BLOCK_TYPE_NAMES[type as (typeof EDITABLE_TYPES)[number]]
    : type === 'video'
      ? BLOCK_TYPE_NAMES.video
      : type
}

export function BlockList({ guideId, blocks }: Props) {
  const router = useRouter()
  const { isBusy, line, run } = useAdminAction()
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [deleting, setDeleting] = useState<EditorBlock | null>(null)
  const [focus, setFocus] = useState<Focus | null>(null)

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

  const move = (block: EditorBlock, direction: 'up' | 'down', place: number) =>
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

  return (
    <Stack as="section" gap="md" labelledBy="guide-blocks-heading">
      <h2 id="guide-blocks-heading" className="ui-heading ui-heading--lg">
        Blocks
      </h2>
      {blocks.length === 0 ? (
        <EmptyState title="No blocks yet" titleLevel={3}>
          Add the first block: a text, steps, a checklist, an info card or a
          link button.
        </EmptyState>
      ) : (
        <ol className="guides-blocks" aria-label="Blocks in order">
          {blocks.map((block, index) => {
            const place = index + 1
            const name = `block ${place} (${typeName(block.type)})`
            return (
              <li key={block.id} className="guides-blocks__item">
                <Card as="article" padding="sm" className="guides-block">
                  <Stack gap="sm">
                    <div className="guides-block__head">
                      <span className="guides-block__place" aria-hidden>
                        {place}
                      </span>
                      <div className="guides-block__about">
                        <h3 className="guides-block__type">
                          {typeName(block.type)}
                        </h3>
                        <Text size="sm" tone="soft">
                          {block.content === null
                            ? 'Not shown to guests: videos come with photo upload.'
                            : blockSummary(block.content)}
                        </Text>
                      </div>
                    </div>
                    {editing === block.id && block.content !== null ? (
                      <BlockForm
                        guideId={guideId}
                        blockId={block.id}
                        block={block.content}
                        onDone={() => setEditing(null)}
                      />
                    ) : (
                      <Cluster gap="xs">
                        <Button
                          id={moveButtonId(block.id, 'up')}
                          size="sm"
                          variant="quiet"
                          disabled={isBusy || index === 0}
                          aria-label={`Move ${name} up`}
                          onClick={() => void move(block, 'up', place)}
                        >
                          ↑ Up
                        </Button>
                        <Button
                          id={moveButtonId(block.id, 'down')}
                          size="sm"
                          variant="quiet"
                          disabled={isBusy || index === blocks.length - 1}
                          aria-label={`Move ${name} down`}
                          onClick={() => void move(block, 'down', place)}
                        >
                          ↓ Down
                        </Button>
                        {block.content === null ? null : (
                          <Button
                            size="sm"
                            variant="secondary"
                            aria-label={`Edit ${name}`}
                            onClick={() => setEditing(block.id)}
                          >
                            Edit
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={isBusy}
                          aria-label={`Delete ${name}`}
                          onClick={() => setDeleting(block)}
                        >
                          Delete
                        </Button>
                      </Cluster>
                    )}
                  </Stack>
                </Card>
              </li>
            )
          })}
        </ol>
      )}
      <ActionStatus line={line} />
      {editing === 'new' ? (
        <Card as="section" title="New block" titleLevel={3}>
          <BlockForm
            guideId={guideId}
            blockId={null}
            block={null}
            onDone={() => setEditing(null)}
          />
        </Card>
      ) : (
        <div>
          <Button variant="primary" onClick={() => setEditing('new')}>
            Add a block
          </Button>
        </div>
      )}
      <Dialog
        isOpen={deleting !== null}
        onClose={() => setDeleting(null)}
        tone="danger"
        title="Delete this block?"
        description="Guests stop seeing it at once if the guide is published. This cannot be undone."
        actions={
          <>
            <Button variant="quiet" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => (deleting ? void remove(deleting) : undefined)}
            >
              Delete block
            </Button>
          </>
        }
      >
        {deleting?.content ? (
          <Text tone="soft">{blockSummary(deleting.content)}</Text>
        ) : null}
      </Dialog>
    </Stack>
  )
}
