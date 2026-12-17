// The guidebook (spec 3.5, 3.7 "Guidebook editor"): every guide, grouped by category, with its apartment (or shared),
// when guests see it, draft or published, and its block count. "New guide" makes a draft and opens its editor.
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { GUIDE_CATEGORIES } from '#/modules/guides'
import { getGuidesList } from '#/server/admin/guides'
import type { GuideListItem } from '#/server/admin/guides-work'
import { ownerPhotoUrl } from './-guides/photo-upload'
import {
  Button,
  Card,
  EmptyState,
  Heading,
  Icon,
  Stack,
  Text,
  TextField,
  SelectField,
} from '#/ui'
import { ArrivalSetup } from './-guides/ArrivalSetup'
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
      <div className="guides-cover" aria-hidden="true">
        {guide.coverId ? (
          <img
            alt=""
            loading="lazy"
            src={ownerPhotoUrl(guide.id, guide.coverId, 'thumbnail')}
          />
        ) : (
          <Icon
            name={
              guide.category === 'entrance'
                ? 'key'
                : guide.category === 'check_out'
                  ? 'depart'
                  : guide.category === 'apartment'
                    ? 'bed'
                    : guide.category === 'building'
                      ? 'home'
                      : 'book'
            }
          />
        )}
      </div>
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
        <li className="guides-chip">
          {guide.apartmentCode === null
            ? 'Shared'
            : `Apartment ${guide.apartmentCode}`}
        </li>
        <li className="guides-chip">{VISIBILITY_NAMES[guide.visibility]}</li>
        <li className="guides-chip">
          {guide.blockCount} {guide.blockCount === 1 ? 'block' : 'blocks'}
        </li>
        {guide.photoCount ? (
          <li className="guides-chip">
            <Icon name="photo" />
            {guide.photoCount} {guide.photoCount === 1 ? 'photo' : 'photos'}
          </li>
        ) : null}
      </ul>
      <GuideStatusPill status={guide.status} />
      <Icon name="next" className="guides-row__arrow" />
    </li>
  )
}

function GuidesPage() {
  const view = Route.useLoaderData()
  const navigate = useNavigate()
  const [isAdding, setIsAdding] = useState(false)
  const [query, search] = useState('')
  const [place, filterPlace] = useState('')
  const [status, filterStatus] = useState('')
  const needle = query.trim().toLocaleLowerCase()
  const matching = view.guides.filter(
    (guide) =>
      (!status || guide.status === status) &&
      (!place || (guide.apartmentCode ?? 'shared') === place) &&
      [
        guide.title.en,
        guide.title.bg,
        CATEGORY_NAMES[guide.category],
        guide.apartmentCode ?? 'Shared',
      ].some((label) => label.toLocaleLowerCase().includes(needle)),
  )
  const totalPublished = view.guides.filter(
    (guide) => guide.status === 'published',
  ).length
  const groups = GUIDE_CATEGORIES.map((category) => ({
    category,
    guides: matching
      .filter((guide) => guide.category === category)
      .sort(byPlace),
  })).filter((group) => group.guides.length > 0)
  return (
    <Stack gap="lg" className="guides-library">
      <div className="guides-library__head">
        <Stack gap="xs">
          <Heading level={1} kicker="Guest experience">
            Guidebook
          </Heading>
          <Text tone="soft" size="sm">
            {totalPublished} published · {view.guides.length - totalPublished}{' '}
            in draft
          </Text>
        </Stack>
        {!isAdding ? (
          <Button
            variant="primary"
            icon="plus"
            onClick={() => setIsAdding(true)}
          >
            New guide
          </Button>
        ) : null}
      </div>
      <ArrivalSetup view={view} />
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
      ) : null}
      {view.guides.length ? (
        <div className="guides-filter">
          <TextField
            type="search"
            label="Find a guide"
            placeholder="Search either language"
            value={query}
            onChange={(event) => search(event.target.value)}
          />
          <SelectField
            label="Apartment"
            placeholder={false}
            options={[
              { value: '', label: 'All guides' },
              { value: 'shared', label: 'Shared' },
              ...view.apartments.map((a) => ({ value: a.code, label: a.code })),
            ]}
            value={place}
            onChange={(event) => filterPlace(event.target.value)}
          />
          <SelectField
            label="Status"
            placeholder={false}
            options={[
              { value: '', label: 'All' },
              { value: 'published', label: 'Published' },
              { value: 'draft', label: 'Draft' },
            ]}
            value={status}
            onChange={(event) => filterStatus(event.target.value)}
          />
        </div>
      ) : null}
      {view.guides.length && groups.length === 0 ? (
        <EmptyState
          title="No matching guides"
          titleLevel={2}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                search('')
                filterPlace('')
                filterStatus('')
              }}
            >
              Clear filters
            </Button>
          }
        >
          Try another title or change the filters.
        </EmptyState>
      ) : groups.length === 0 ? (
        <EmptyState title="No guides yet" titleLevel={2}>
          Create a draft with directions, a photo of the entrance or a check-out
          checklist. You decide when guests see it.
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
