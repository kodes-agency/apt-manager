// The guidebook (spec 3.5, 3.7 "Guidebook editor"): every guide, grouped by category, with its apartment (or shared),
// when guests see it, draft or published, and its block count. "New guide" makes a draft and opens its editor.
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { GUIDE_CATEGORIES } from '#/modules/guides'
import { getGuidesList } from '#/server/admin/guides'
import type { GuideListItem } from '#/server/admin/guides-work'
import { Button, Card, EmptyState, Heading, Lede, Stack } from '#/ui'
import { GuideMetaForm } from './-guides/GuideMetaForm'
import { GuideStatusPill } from './-guides/GuideStatusPill'
import { CATEGORY_NAMES, VISIBILITY_NAMES } from './-guides/labels'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

export const Route = createFileRoute('/admin/guides/')({
  loader: () => getGuidesList(),
  head: () => ({ meta: [{ title: 'Guidebook · admin' }] }),
  component: GuidesPage,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

/** Shared guides first, then each apartment's, then by the owner's order. */
function byPlace(a: GuideListItem, b: GuideListItem): number {
  const place = (g: GuideListItem) => g.apartmentCode ?? ''
  return place(a).localeCompare(place(b)) || a.sortOrder - b.sortOrder
}

function GuideRow({ guide }: { readonly guide: GuideListItem }) {
  return (
    <li className="guides-row">
      <div className="guides-row__main">
        <Link
          to="/admin/guides/$guideId"
          params={{ guideId: guide.id }}
          className="guides-row__title"
        >
          {guide.title.en}
        </Link>
        {guide.title.bg === '' ? null : (
          <span className="guides-row__bg" lang="bg">
            {guide.title.bg}
          </span>
        )}
      </div>
      <ul className="guides-row__facts" aria-label="About this guide">
        <li>
          <GuideStatusPill status={guide.status} />
        </li>
        <li className="guides-chip">
          {guide.apartmentCode === null
            ? 'Shared'
            : `Apartment ${guide.apartmentCode}`}
        </li>
        <li className="guides-chip">{VISIBILITY_NAMES[guide.visibility]}</li>
        <li className="guides-chip">
          {guide.blockCount} {guide.blockCount === 1 ? 'block' : 'blocks'}
        </li>
      </ul>
    </li>
  )
}

function GuidesPage() {
  const view = Route.useLoaderData()
  const navigate = useNavigate()
  const [isAdding, setIsAdding] = useState(false)
  const groups = GUIDE_CATEGORIES.map((category) => ({
    category,
    guides: view.guides
      .filter((guide) => guide.category === category)
      .sort(byPlace),
  })).filter((group) => group.guides.length > 0)
  return (
    <Stack gap="xl">
      <Stack gap="sm">
        <Heading level={1} kicker="Welcome book">
          Guidebook
        </Heading>
        <Lede>
          Guides for the building, the entrance, the area and each apartment.
          Guests see published guides only: “before check-in” ones from their
          first visit, “after check-in” ones once they have checked in.
        </Lede>
      </Stack>
      {isAdding ? (
        <Card as="section" title="New guide" titleLevel={2}>
          <GuideMetaForm
            guide={null}
            apartments={view.apartments}
            onSaved={(id) =>
              navigate({
                to: '/admin/guides/$guideId',
                params: { guideId: id },
              })
            }
            onCancel={() => setIsAdding(false)}
          />
        </Card>
      ) : (
        <div>
          <Button variant="primary" onClick={() => setIsAdding(true)}>
            New guide
          </Button>
        </div>
      )}
      {groups.length === 0 ? (
        <EmptyState title="No guides yet" titleLevel={2}>
          Start with “Getting here” for the area, then the apartment notes with
          the Wi-Fi and a check-out checklist.
        </EmptyState>
      ) : (
        groups.map((group) => (
          <Stack
            as="section"
            gap="sm"
            key={group.category}
            labelledBy={`guides-${group.category}`}
          >
            <h2
              id={`guides-${group.category}`}
              className="ui-heading ui-heading--md guides-group__title"
            >
              {CATEGORY_NAMES[group.category]}
            </h2>
            <ul className="guides-list">
              {group.guides.map((guide) => (
                <GuideRow key={guide.id} guide={guide} />
              ))}
            </ul>
          </Stack>
        ))
      )}
    </Stack>
  )
}
