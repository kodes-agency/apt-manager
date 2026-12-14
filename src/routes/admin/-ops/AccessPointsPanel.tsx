// Access points: the ways a guest gets in (keypad doors, a lockbox, instructions). Not seeded: the owner makes
// them here. The lockbox code is masked; "Show code" fetches it for a moment and hides it again.
import { useState } from 'react'
import { revealStaticCodeFn } from '#/server/admin/access-points'
import type {
  AccessPointsView,
  ApartmentOption,
  GuideOption,
} from '#/server/admin/access-points-work'
import {
  Button,
  Card,
  Cluster,
  EmptyState,
  FactList,
  Stack,
  StatusPill,
  Text,
} from '#/ui'
import { AccessPointForm } from './AccessPointForm'
import {
  KIND_LABELS,
  METHOD_LABELS,
  ROLE_LABELS,
  SHOW_FROM_LABELS,
} from './access-point-labels'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'

type Point = AccessPointsView['points'][number]

const HIDE_AFTER_MS = 30_000

function CodeReveal({ pointId }: { readonly pointId: string }) {
  const { isBusy, line, run } = useAdminAction()
  const [code, setCode] = useState<string | null>(null)
  const show = () =>
    run(async () => {
      const { code: shown } = await revealStaticCodeFn({
        data: { id: pointId },
      })
      if (shown === null) {
        return { tone: 'danger', text: 'The stored code could not be read.' }
      }
      setCode(shown)
      setTimeout(() => setCode(null), HIDE_AFTER_MS)
      return { tone: 'success', text: 'Shown for 30 seconds.' }
    })
  return (
    <Stack gap="xs">
      <Cluster gap="sm">
        {code === null ? (
          <Text as="span" isNumeric>
            <span aria-label="Code hidden">••••••</span>
          </Text>
        ) : (
          <span className="ops-secret" data-testid="lockbox-code">
            {code}
          </span>
        )}
        <Button
          variant="secondary"
          size="sm"
          isLoading={isBusy}
          onClick={code === null ? show : () => setCode(null)}
        >
          {code === null ? 'Show code' : 'Hide code'}
        </Button>
      </Cluster>
      <ActionStatus line={line} />
    </Stack>
  )
}

/** The linked guide's title as a fact, when the point links one. */
function guideFact(point: Point, guides: readonly GuideOption[]) {
  if (point.guideId === null) return []
  const guide = guides.find((g) => g.id === point.guideId)
  return [{ term: 'Guide', value: guide?.title ?? 'Unknown guide' }]
}

function PointCard({
  point,
  apartments,
  guides,
}: {
  readonly point: Point
  readonly apartments: readonly ApartmentOption[]
  readonly guides: readonly GuideOption[]
}) {
  const [isEditing, setIsEditing] = useState(false)
  const apartment = apartments.find((a) => a.id === point.apartmentId)
  return (
    <Card as="article" title={point.name} titleLevel={3}>
      <Cluster gap="xs">
        <StatusPill kind="doorCode" tone={point.active ? 'done' : 'waiting'}>
          {point.active ? 'In use' : 'Not in use'}
        </StatusPill>
        <Text as="span" tone="soft" size="sm">
          {ROLE_LABELS[point.role]}
        </Text>
      </Cluster>
      <FactList
        layout="grid"
        facts={[
          { term: 'Kind', value: KIND_LABELS[point.kind] },
          {
            term: 'Belongs to',
            value: apartment
              ? `Apartment ${apartment.code}`
              : 'Every apartment',
          },
          { term: 'Way in', value: METHOD_LABELS[point.method] },
          { term: 'Shown', value: SHOW_FROM_LABELS[point.showFrom] },
          ...(point.providerDeviceId === null
            ? []
            : [{ term: 'Keypad id', value: point.providerDeviceId }]),
          ...guideFact(point, guides),
        ]}
      />
      {point.hasStaticCode ? <CodeReveal pointId={point.id} /> : null}
      {isEditing ? (
        <AccessPointForm
          point={point}
          apartments={apartments}
          guides={guides}
          onDone={() => setIsEditing(false)}
        />
      ) : (
        <div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setIsEditing(true)}
          >
            Edit {point.name}
          </Button>
        </div>
      )}
    </Card>
  )
}

export function AccessPointsPanel({
  view,
}: {
  readonly view: AccessPointsView
}) {
  const [isAdding, setIsAdding] = useState(false)
  return (
    <Stack as="section" gap="md" labelledBy="access-points-heading">
      <Stack gap="xs">
        <h2 id="access-points-heading" className="ui-heading ui-heading--lg">
          Access points
        </h2>
        <Text tone="soft">
          Each way a guest can get in: the keypad doors, a lockbox, directions
          to the entrance. Door codes are made for the SwitchBot keypad doors.
        </Text>
      </Stack>
      {view.points.length === 0 ? (
        <EmptyState title="No access points yet" titleLevel={3}>
          Add the A10 and A11 doors with their SwitchBot keypad ids, and the
          lockbox if there is one.
        </EmptyState>
      ) : (
        <div className="ops-grid-2">
          {view.points.map((point) => (
            <PointCard
              key={point.id}
              point={point}
              apartments={view.apartments}
              guides={view.guides}
            />
          ))}
        </div>
      )}
      {isAdding ? (
        <Card as="section" title="New access point" titleLevel={3}>
          <AccessPointForm
            point={null}
            apartments={view.apartments}
            guides={view.guides}
            onDone={() => setIsAdding(false)}
          />
        </Card>
      ) : (
        <div>
          <Button variant="primary" onClick={() => setIsAdding(true)}>
            Add an access point
          </Button>
        </div>
      )}
    </Stack>
  )
}
