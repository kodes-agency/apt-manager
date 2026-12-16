// Publish or take back a guide, and delete it (asked first in the in-page danger dialog). Publishing needs a block a
// guest can see; the answer says so when there is none.
import { useNavigate, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { deleteGuideFn, publishGuideFn } from '#/server/admin/guides'
import type { GuideEditorView } from '#/server/admin/guides-work'
import { Button, Cluster, Dialog, Stack, Text, Icon } from '#/ui'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'
import { GuideStatusPill } from './GuideStatusPill'

const REFUSALS: Readonly<Partial<Record<string, string>>> = {
  no_blocks: 'Add at least one block before publishing.',
  not_found: 'This guide no longer exists.',
}

export function GuideActions({
  view,
  editing,
}: {
  readonly view: GuideEditorView
  readonly editing: boolean
}) {
  const router = useRouter()
  const navigate = useNavigate()
  const { isBusy, line, run } = useAdminAction()
  const [isDeleting, setIsDeleting] = useState(false)
  const { guide } = view
  const isPublished = guide.status === 'published'

  const togglePublished = () =>
    run(async () => {
      const answer = await publishGuideFn({
        data: { guideId: guide.id, published: !isPublished },
      })
      if (!answer.ok)
        return {
          tone: 'danger',
          text: REFUSALS[answer.kind] ?? 'Nothing changed.',
        }
      await router.invalidate()
      return {
        tone: 'success',
        text: isPublished
          ? 'Back to draft: guests no longer see it.'
          : 'Published: guests see it at the right stage.',
      }
    })

  const remove = () =>
    run(async () => {
      setIsDeleting(false)
      const answer = await deleteGuideFn({ data: { guideId: guide.id } })
      if (!answer.ok)
        return { tone: 'danger', text: 'This guide no longer exists.' }
      await navigate({ to: '/admin/guides' })
      return { tone: 'success', text: 'Guide deleted.' }
    })

  return (
    <Stack gap="sm">
      <Cluster gap="sm" align="center">
        <GuideStatusPill status={guide.status} />
        <Button
          variant={isPublished ? 'secondary' : 'primary'}
          disabled={editing && !isPublished}
          isLoading={isBusy}
          onClick={() => void togglePublished()}
        >
          {isPublished ? 'Unpublish' : 'Publish'}
        </Button>
        <Button
          variant="quiet"
          aria-label="Delete guide"
          title="Delete guide"
          disabled={editing || isBusy}
          className="guides-delete"
          onClick={() => setIsDeleting(true)}
        >
          <Icon name="trash" />
        </Button>
      </Cluster>
      <ActionStatus line={line} />
      <Dialog
        isOpen={isDeleting}
        onClose={() => setIsDeleting(false)}
        tone="danger"
        title="Delete this guide?"
        description="Its blocks go with it, guests stop seeing it at once, and an access point that links to it loses the link. This cannot be undone."
        actions={
          <>
            <Button variant="quiet" onClick={() => setIsDeleting(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              Delete guide
            </Button>
          </>
        }
      >
        <Text tone="soft">{guide.title.en}</Text>
      </Dialog>
    </Stack>
  )
}
