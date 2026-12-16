// One guide's editor: its details (title in both languages, category, apartment, when guests see it, order), the
// blocks (add, edit, move, delete), a preview in English and Bulgarian with the guest page's own components, publish
// and unpublish, and delete. Every change is a POST admin server function, audited by field name only.
import { useCallback, useMemo, useRef, useState } from 'react'
import { arrivalType, isArrivalBlock } from '#/modules/guides'
import { EditorContext } from './-guides/draft'
import type { BlockDraft } from './-guides/draft'
import type { GuideEditorView } from '#/server/admin/guides-work'
import { Link, createFileRoute } from '@tanstack/react-router'
import { getGuideEditor } from '#/server/admin/guides'
import {
  Button,
  Card,
  EmptyState,
  Heading,
  Stack,
  Text,
  Icon,
  buttonClassName,
} from '#/ui'
import { BlockList } from './-guides/BlockList'
import { GuideActions } from './-guides/GuideActions'
import { GuideMetaForm } from './-guides/GuideMetaForm'
import { GuidePreview } from './-guides/GuidePreview'
import { CATEGORY_NAMES, VISIBILITY_NAMES } from './-guides/labels'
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
  return <Editor view={view} key={view.guide.id} />
}

function Editor({ view }: { readonly view: GuideEditorView }) {
  const { guide } = view
  const [preview, setPreview] = useState(false)
  const [draft, setDraft] = useState<BlockDraft | null>(null)
  const details = useRef<HTMLElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  const previous = useRef(0)
  const place = view.apartments.find((a) => a.id === guide.apartmentId)?.code
  const showPreview = useCallback(() => {
    previous.current = window.scrollY
    setPreview(true)
    requestAnimationFrame(() =>
      tabs.current?.scrollIntoView({ block: 'start' }),
    )
  }, [])
  const edit = () => {
    setPreview(false)
    requestAnimationFrame(() => window.scrollTo(0, previous.current))
  }
  const editor = useMemo(
    () => ({
      displayDraft: setDraft,
      showPreview,
      published: guide.status === 'published',
      arrival: arrivalType(guide),
      featuredBlock:
        view.blocks.find((b) => isArrivalBlock(b.type))?.id ?? null,
    }),
    [guide, view.blocks, showPreview],
  )
  return (
    <EditorContext.Provider value={editor}>
      <Stack gap="md" className="guides-workspace">
        <div className="guides-toolbar">
          <BackLink />
          <Button
            size="sm"
            variant="quiet"
            icon="gear"
            onClick={() => {
              setPreview(false)
              requestAnimationFrame(() => {
                details.current?.scrollIntoView({ block: 'start' })
                details.current?.focus({ preventScroll: true })
              })
            }}
          >
            Details
          </Button>
        </div>
        <div className="guides-head">
          <Stack gap="xs">
            <Heading level={1} kicker={CATEGORY_NAMES[guide.category]}>
              {guide.title.en}
            </Heading>
            <Text tone="soft" size="sm">
              {place ? 'Apartment ' + place : 'Shared across apartments'} ·{' '}
              {VISIBILITY_NAMES[guide.visibility]}
            </Text>
          </Stack>
          <GuideActions view={view} editing={draft !== null} />
        </div>
        <div
          className="guides-tabs guides-mobile-only"
          ref={tabs}
          role="group"
          aria-label="Guide view"
        >
          <button
            type="button"
            aria-pressed={!preview}
            onClick={() => {
              if (preview) edit()
            }}
          >
            <Icon name="edit" />
            Edit
          </button>
          <button
            type="button"
            aria-pressed={preview}
            onClick={() => {
              if (!preview) showPreview()
            }}
          >
            <Icon name="view" />
            Preview
          </button>
        </div>
        <div className="guides-editor" data-view={preview ? 'preview' : 'edit'}>
          <Stack gap="lg" className="guides-editor__work">
            <BlockList guideId={guide.id} blocks={view.blocks} />
            <section
              ref={details}
              tabIndex={-1}
              aria-label="Guide settings"
              className="guides-settings"
            >
              <Card title="Details" titleLevel={2}>
                <GuideMetaForm
                  key={guide.id}
                  guide={guide}
                  apartments={view.apartments}
                />
                <p className="guides-hint">
                  Guest address · …/guides/{guide.slug}
                </p>
              </Card>
            </section>
          </Stack>
          <GuidePreview view={view} draft={draft} onBack={edit} />
        </div>
      </Stack>
    </EditorContext.Provider>
  )
}
