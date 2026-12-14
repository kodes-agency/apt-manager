// The guide's blocks in order, each with move up / move down (buttons, so the keyboard and screen readers can reorder
// too; focus stays on the moved block), edit and delete (asked first in an in-page dialog), and "Add a block".
import type { EditorBlock } from '#/server/admin/guides-work'
import { Button, Card, Dialog, EmptyState, Stack, Text } from '#/ui'
import { ActionStatus } from '../-shared/ActionStatus'
import { BlockForm } from './BlockForm'
import { BlockItem } from './BlockItem'
import { blockSummary } from './block-form'
import { useBlockActions } from './use-block-actions'

interface Props {
  readonly guideId: string
  readonly blocks: readonly EditorBlock[]
}

export function BlockList({ guideId, blocks }: Props) {
  const {
    isBusy,
    line,
    editing,
    setEditing,
    deleting,
    setDeleting,
    move,
    remove,
  } = useBlockActions(guideId, blocks)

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
          {blocks.map((block, index) => (
            <BlockItem
              key={block.id}
              guideId={guideId}
              block={block}
              index={index}
              count={blocks.length}
              isBusy={isBusy}
              isEditing={editing === block.id}
              onMove={(direction) => void move(block, direction, index + 1)}
              onEdit={() => setEditing(block.id)}
              onEditDone={() => setEditing(null)}
              onDelete={() => setDeleting(block)}
            />
          ))}
        </ol>
      )}
      <ActionStatus line={line} />
      {editing === 'new' ? (
        <Card as="section" title="New block" titleLevel={3}>
          <BlockForm
            guideId={guideId}
            blockId={null}
            block={null}
            loadedUpdatedAt={null}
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
