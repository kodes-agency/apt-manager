// The guide's blocks in order, each with move up / move down (buttons, so the keyboard and screen readers can reorder
// too; focus stays on the moved block), edit and delete (asked first in an in-page dialog), and "Add a block".
import { EditorContext } from './draft'
import { useContext, useState } from 'react'
import { blockPhotoIds } from '#/modules/guides'
import type { EditableBlockType } from '#/modules/guides'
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
  const editor = useContext(EditorContext)
  const featured = editor?.arrival
  const [initialType, setInitialType] = useState<EditableBlockType>('text')
  const photoCount = new Set(blocks.flatMap((b) => blockPhotoIds(b.content)))
    .size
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

  function add(type: EditableBlockType) {
    setInitialType(type)
    setEditing('new')
    requestAnimationFrame(() =>
      document
        .getElementById('guides-new')
        ?.scrollIntoView({ block: 'nearest' }),
    )
  }
  return (
    <Stack as="section" gap="md" labelledBy="guide-blocks-heading">
      <div className="guides-content-head">
        <h2 id="guide-blocks-heading" className="ui-heading ui-heading--lg">
          Content
        </h2>
        <span>
          {blocks.length} {blocks.length === 1 ? 'block' : 'blocks'} ·{' '}
          {photoCount} {photoCount === 1 ? 'photo' : 'photos'}
        </span>
      </div>
      {featured && !editor.featuredBlock && editing === null ? (
        <Card tone="inset">
          <Stack gap="sm">
            <Text size="sm">
              {featured === 'arrival'
                ? 'Feature the address, maps and parking on Home and Access from the first visit.'
                : 'Show the way from the lift to this apartment on Access and link its door photos.'}
            </Text>
            <div>
              <Button
                icon="location"
                variant="primary"
                onClick={() => add(featured)}
                disabled={isBusy}
              >
                {featured === 'arrival'
                  ? 'Add arrival details'
                  : 'Add door directions'}
              </Button>
            </div>
          </Stack>
        </Card>
      ) : null}
      {editing === 'new' ? (
        <div id="guides-new">
          <Card as="section" title="New block" titleLevel={3}>
            <BlockForm
              guideId={guideId}
              initialType={initialType}
              blockId={null}
              block={null}
              loadedUpdatedAt={null}
              onDone={() => setEditing(null)}
            />
          </Card>
        </div>
      ) : editing === null ? (
        <div className="guides-add">
          <Button
            size="sm"
            icon="plus"
            variant="primary"
            onClick={() => add('text')}
            disabled={isBusy}
          >
            Add a block
          </Button>
          <Button
            size="sm"
            icon="photo"
            variant="secondary"
            onClick={() => add('photo')}
            disabled={isBusy}
          >
            Add photo
          </Button>
          <Button
            size="sm"
            icon="steps"
            variant="secondary"
            onClick={() => add('steps')}
            disabled={isBusy}
          >
            Add steps
          </Button>
        </div>
      ) : null}
      {blocks.length === 0 && editing === null ? (
        <EmptyState title="Start your guide" titleLevel={3}>
          Add a photo of a landmark, write directions step by step, or start
          with a short welcome.
        </EmptyState>
      ) : null}
      {blocks.length > 0 ? (
        <ol className="guides-blocks" aria-label="Blocks in order">
          {blocks.map((block, index) => (
            <BlockItem
              key={block.id}
              guideId={guideId}
              block={block}
              index={index}
              count={blocks.length}
              isBusy={isBusy}
              isOccupied={editing !== null}
              isEditing={editing === block.id}
              onMove={(direction) => void move(block, direction, index + 1)}
              onEdit={() => setEditing(block.id)}
              onEditDone={() => setEditing(null)}
              onDelete={() => setDeleting(block)}
            />
          ))}
        </ol>
      ) : null}
      <ActionStatus line={line} />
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
