// One block of the guide in the list: its place, type and summary, and either its edit form or its buttons (move up,
// move down, edit, delete).
import type { EditorBlock } from '#/server/admin/guides-work'
import { blockPhotoIds } from '#/modules/guides'
import { ownerPhotoUrl } from './photo-upload'
import { Button, Card, Icon, Stack, Text } from '#/ui'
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
  readonly isOccupied: boolean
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
  isOccupied,
  isEditing,
  onMove,
  onEdit,
  onEditDone,
  onDelete,
}: Props) {
  const photos = blockPhotoIds(block.content)
  const place = index + 1
  const name = `block ${place} (${typeName(block.type)})`
  return (
    <li className="guides-blocks__item" data-editing={isEditing}>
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
                  ? 'This block is unavailable to guests.'
                  : blockSummary(block.content)}
              </Text>
            </div>
            {photos[0] && !isEditing ? (
              <div className="guides-block__thumb">
                <img
                  alt=""
                  loading="lazy"
                  src={ownerPhotoUrl(guideId, photos[0], 'thumbnail')}
                />
                {photos.length > 1 ? <span>+{photos.length - 1}</span> : null}
              </div>
            ) : null}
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
            <div className="guides-block__controls">
              <div className="guides-tools">
                {(['up', 'down'] as const).map((direction) => (
                  <button
                    type="button"
                    key={direction}
                    id={moveButtonId(block.id, direction)}
                    title={direction === 'up' ? 'Move up' : 'Move down'}
                    disabled={
                      isBusy ||
                      (direction === 'up' ? index === 0 : index === count - 1)
                    }
                    aria-label={'Move ' + name + ' ' + direction}
                    onClick={() => onMove(direction)}
                  >
                    {direction === 'up' ? '↑' : '↓'}
                  </button>
                ))}
              </div>
              <div className="guides-tools">
                {block.content === null ? null : (
                  <Button
                    size="sm"
                    variant="quiet"
                    icon="edit"
                    aria-label={'Edit ' + name}
                    onClick={onEdit}
                    disabled={isBusy || isOccupied}
                  >
                    Edit
                  </Button>
                )}
                <button
                  type="button"
                  className="guides-delete"
                  title="Delete block"
                  disabled={isBusy || isOccupied}
                  aria-label={'Delete ' + name}
                  onClick={onDelete}
                >
                  <Icon name="trash" />
                </button>
              </div>
            </div>
          )}
        </Stack>
      </Card>
    </li>
  )
}
