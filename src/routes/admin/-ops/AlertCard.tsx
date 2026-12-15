// One alert on the alerts page: severity in words and colour, the text, when, and what the owner can do: acknowledge
// (way-in alerts), resolve (event alerts no check resolves), or nothing because it clears by itself when fixed.
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { acknowledgeAlertFn, resolveAlertFn } from '#/server/admin/alerts'
import type { AlertItem } from '#/server/admin/alerts-work'
import {
  Button,
  Cluster,
  StatusPill,
  Text,
  buttonClassName,
  formatSofiaDateTime,
} from '#/ui'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'

function whenLine(alert: AlertItem): string {
  const raised = formatSofiaDateTime(new Date(alert.createdAt), 'en')
  if (alert.resolvedAt !== null) {
    return `Raised ${raised}. Resolved ${formatSofiaDateTime(new Date(alert.resolvedAt), 'en')}.`
  }
  return alert.acknowledgedAt === null
    ? `Raised ${raised}.`
    : `Raised ${raised}. Acknowledged ${formatSofiaDateTime(new Date(alert.acknowledgedAt), 'en')}.`
}

export function AlertCard({
  alert,
  titleLevel,
}: {
  readonly alert: AlertItem
  readonly titleLevel: 2 | 3
}) {
  const Title = `h${titleLevel}` as const
  const router = useRouter()
  const { isBusy, line, run } = useAdminAction()
  const [pressed, setPressed] = useState<'acknowledge' | 'resolve' | null>(null)
  const resolve = () => {
    setPressed('resolve')
    return run(async () => {
      const outcome = await resolveAlertFn({ data: { alertId: alert.id } })
      await router.invalidate()
      if (outcome === 'resolved') return { tone: 'success', text: 'Resolved.' }
      return outcome === 'source_owned'
        ? {
            tone: 'danger',
            text: 'This alert clears by itself once the cause is fixed.',
          }
        : { tone: 'danger', text: 'This alert is already resolved.' }
    })
  }
  const acknowledge = () => {
    setPressed('acknowledge')
    return run(async () => {
      const outcome = await acknowledgeAlertFn({ data: { alertId: alert.id } })
      await router.invalidate()
      return outcome === 'acknowledged'
        ? { tone: 'success', text: 'Acknowledged. It will not repeat.' }
        : { tone: 'danger', text: 'This alert is already resolved.' }
    })
  }
  const isOpen = alert.resolvedAt === null
  return (
    <li className="ops-alert" data-severity={alert.severity}>
      <Cluster gap="xs">
        <StatusPill
          kind="attention"
          tone={alert.severity === 'urgent' ? 'problem' : 'progress'}
        >
          {alert.severity === 'urgent' ? 'Urgent' : 'Normal'}
        </StatusPill>
        <Title className="ops-alert__title">{alert.title}</Title>
      </Cluster>
      <Text>{alert.body}</Text>
      <p className="ops-alert__meta">{whenLine(alert)}</p>
      {alert.repeatsUntilResolved ? (
        <Text size="sm" tone="soft">
          This one repeats until it is resolved. Acknowledging does not stop it.
        </Text>
      ) : null}
      {isOpen && !alert.canResolve ? (
        <Text size="sm" tone="soft">
          Clears by itself when fixed.
        </Text>
      ) : null}
      <Cluster gap="sm">
        {alert.canAcknowledge ? (
          <Button
            variant="primary"
            size="sm"
            isLoading={isBusy && pressed === 'acknowledge'}
            disabled={isBusy}
            onClick={acknowledge}
          >
            Acknowledge
          </Button>
        ) : null}
        {alert.canResolve ? (
          <Button
            variant="secondary"
            size="sm"
            icon="check"
            isLoading={isBusy && pressed === 'resolve'}
            disabled={isBusy}
            onClick={resolve}
          >
            Resolve
          </Button>
        ) : null}
        {alert.linkPath === null ? null : (
          <a
            className={buttonClassName({ variant: 'secondary', size: 'sm' })}
            href={alert.linkPath}
          >
            {alert.kind === 'esti_reminder' ? 'Open ЕСТИ' : 'Open'}
          </a>
        )}
      </Cluster>
      <ActionStatus line={line} />
    </li>
  )
}
