// One block of the guide in the list: its place, type and summary, and either its edit form or its buttons (move up,
// move down, edit, delete).
import type { EditorBlock } from '#/server/admin/guides-work'
import { Button, Card, Cluster, Stack, Text } from '#/ui'
import { BlockForm } from './BlockForm'
import { blockSummary } from './block-form'
import { BLOCK_TYPE_NAMES, EDITABLE_TYPES } from './labels'
import { moveButtonId } from './use-block-actions'
import type { Direction } from './use-block-actions'

function typeName(type: string): string {
  return EDITABLE_TYPES.find((t) => t === type)
    ? BLOCK_TYPE_NAMES[type as (typeof EDITABLE_TYPES)[number]]
    : type === 'video'
      ? BLOCK_TYPE_NAMES.video
      : type
}

interface Props {
  readonly guideId: string
  readonly block: EditorBlock
  readonly index: number
  readonly count: number
  readonly isBusy: boolean
  readonly isEditing: boolean
  readonly onMove: (direction: Direction) => void
  readonly onEdit: () => void
  readonly onEditDone: () => void
  readonly onDelete: () => void
}

export function BlockItem({
  guideId,
  block,
  index,
  count,
  isBusy,
  isEditing,
  onMove,
  onEdit,
  onEditDone,
  onDelete,
}: Props) {
  const place = index + 1
  const name = `block ${place} (${typeName(block.type)})`
  return (
    <li className="guides-blocks__item">
      <Card as="article" padding="sm" className="guides-block">
        <Stack gap="sm">
          <div className="guides-block__head">
            <span className="guides-block__place" aria-hidden>
              {place}
            </span>
            <div className="guides-block__about">
              <h3 className="guides-block__type">{typeName(block.type)}</h3>
              <Text size="sm" tone="soft">
                {block.content === null
                  ? 'Not shown to guests: videos come with photo upload.'
                  : blockSummary(block.content)}
              </Text>
            </div>
          </div>
          {isEditing && block.content !== null ? (
            <BlockForm
              guideId={guideId}
              blockId={block.id}
              block={block.content}
              loadedUpdatedAt={block.updatedAt}
              onDone={onEditDone}
            />
          ) : (
            <Cluster gap="xs">
              <Button
                id={moveButtonId(block.id, 'up')}
                size="sm"
                variant="quiet"
                disabled={isBusy || index === 0}
                aria-label={`Move ${name} up`}
                onClick={() => onMove('up')}
              >
                ↑ Up
              </Button>
              <Button
                id={moveButtonId(block.id, 'down')}
                size="sm"
                variant="quiet"
                disabled={isBusy || index === count - 1}
                aria-label={`Move ${name} down`}
                onClick={() => onMove('down')}
              >
                ↓ Down
              </Button>
              {block.content === null ? null : (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`Edit ${name}`}
                  onClick={onEdit}
                >
                  Edit
                </Button>
              )}
              <Button
                size="sm"
                variant="danger"
                disabled={isBusy}
                aria-label={`Delete ${name}`}
                onClick={onDelete}
              >
                Delete
              </Button>
            </Cluster>
          )}
        </Stack>
      </Card>
    </li>
  )
}
