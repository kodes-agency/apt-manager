// One guide's editor: its details (title in both languages, category, apartment, when guests see it, order), the
// blocks (add, edit, move, delete), a preview in English and Bulgarian with the guest page's own components, publish
// and unpublish, and delete. Every change is a POST admin server function, audited by field name only.
import { Link, createFileRoute } from '@tanstack/react-router'
import { getGuideEditor } from '#/server/admin/guides'
import { Card, EmptyState, Heading, Stack, Text, buttonClassName } from '#/ui'
import { BlockList } from './-guides/BlockList'
import { GuideActions } from './-guides/GuideActions'
import { GuideMetaForm } from './-guides/GuideMetaForm'
import { GuidePreview } from './-guides/GuidePreview'
import { CATEGORY_NAMES } from './-guides/labels'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

export const Route = createFileRoute('/admin/guides/$guideId')({
  loader: ({ params }) => getGuideEditor({ data: { guideId: params.guideId } }),
  head: () => ({ meta: [{ title: 'Guide · admin' }] }),
  component: GuideEditorPage,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function BackLink() {
  return (
    <Link to="/admin/guides" className="guides-back">
      ← All guides
    </Link>
  )
}

function GuideEditorPage() {
  const view = Route.useLoaderData()
  if (view.kind === 'not_found') {
    return (
      <section aria-labelledby="guide-missing">
        <EmptyState
          title={<span id="guide-missing">This guide is not here</span>}
          titleLevel={1}
          action={
            <Link
              to="/admin/guides"
              className={buttonClassName({ variant: 'primary' })}
            >
              All guides
            </Link>
          }
        >
          It may have been deleted, or the address is wrong.
        </EmptyState>
      </section>
    )
  }
  const { guide } = view
  return (
    <Stack gap="xl">
      <Stack gap="sm">
        <BackLink />
        <Heading level={1} kicker={CATEGORY_NAMES[guide.category]}>
          {guide.title.en}
        </Heading>
        <Text tone="soft" size="sm">
          Guest address: …/guides/{guide.slug}
        </Text>
        <GuideActions view={view} />
      </Stack>
      <div className="guides-editor">
        <Stack gap="xl" className="guides-editor__work">
          <Card as="section" title="Details" titleLevel={2}>
            <GuideMetaForm
              key={guide.id}
              guide={guide}
              apartments={view.apartments}
            />
          </Card>
          <BlockList guideId={guide.id} blocks={view.blocks} />
        </Stack>
        <GuidePreview view={view} />
      </div>
    </Stack>
  )
}
