import { Link, useNavigate } from '@tanstack/react-router'
import { saveGuideFn } from '#/server/admin/guides'
import type { GuidesListView } from '#/server/admin/guides-work'
import { Button, Icon, Stack, Text, buttonClassName } from '#/ui'
import { useAdminAction } from '../-shared/use-admin-action'
import { ActionStatus } from '../-shared/ActionStatus'

/** These are ordinary editable drafts. Creating one never changes a guest's page. */
export function ArrivalSetup({ view }: { readonly view: GuidesListView }) {
  const { run, line, isBusy } = useAdminAction()
  const navigate = useNavigate()
  const places = [null, ...view.apartments]
  return (
    <details className="arrival-setup">
      <summary>
        <Icon name="location" />
        <span>
          Getting here
          <span className="arrival-setup__hint">
            Address, parking, entrance and apartment directions
          </span>
        </span>
        <Icon name="chevron" />
      </summary>
      <Stack gap="md">
        <Text size="sm" tone="soft">
          Set up the building once. Add the final steps for each apartment.
          Publish when ready. If several guides have directions for the same
          place, guests see the first published one in your guide order.
        </Text>
        {places.map((place) => {
          const title = place
            ? { en: 'Find ' + place.code, bg: 'Как да намерите ' + place.code }
            : { en: 'Directions and parking', bg: 'Упътване и паркиране' }
          const matches = view.guides.filter(
            (g) =>
              g.apartmentCode === (place?.code ?? null) &&
              g.category === 'entrance' &&
              (place !== null || g.visibility === 'before_check_in'),
          )
          const guide =
            matches.find((g) => g.featured && g.status === 'published') ??
            matches.find((g) => g.featured) ??
            matches.find((g) => g.title.en === title.en && g.status === 'draft')
          const label = place
            ? 'Apartment ' + place.code
            : 'Building and parking'
          const create = () =>
            run(async () => {
              const made = await saveGuideFn({
                data: {
                  guideId: null,
                  values: {
                    title,
                    apartmentId: place?.id ?? null,
                    visibility: place ? 'after_check_in' : 'before_check_in',
                    category: 'entrance',
                    sortOrder: 0,
                  },
                },
              })
              if (!made.ok)
                return {
                  tone: 'danger',
                  text: 'Could not create the draft. Please try again.',
                }
              await navigate({
                to: '/admin/guides/$guideId',
                params: { guideId: made.id },
              })
              return { tone: 'success', text: 'Draft created.' }
            })
          return (
            <div key={label} className="arrival-setup__row">
              <div>
                <strong>{label}</strong>
                <Text size="sm" tone="soft">
                  {guide
                    ? guide.title.en + ' · ' + guide.status
                    : place
                      ? 'Door directions and photos after check-in'
                      : 'Address, transport and entrance before check-in'}
                </Text>
              </div>
              {guide ? (
                <Link
                  to="/admin/guides/$guideId"
                  params={{ guideId: guide.id }}
                  className={buttonClassName({
                    variant: 'secondary',
                    size: 'sm',
                  })}
                  aria-label={'Edit guide for ' + label}
                >
                  Edit guide
                </Link>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="plus"
                  aria-label={'Create draft for ' + label}
                  onClick={() => void create()}
                  disabled={isBusy}
                >
                  Create draft
                </Button>
              )}
            </div>
          )
        })}
        <ActionStatus line={line} />
      </Stack>
    </details>
  )
}
