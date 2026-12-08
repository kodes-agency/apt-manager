// The stay's open alerts, urgent first. "Acknowledge" stops a way-in alert repeating (mode 1); an alert that repeats
// until resolved (mode 2) says so instead of offering a button that would do nothing. "Resolve" closes an event alert
// no check would ever close (final admin review ADM-1); the others say they clear by themselves when fixed.
import {
  acknowledgeStayAlertFn,
  resolveStayAlertFn,
} from '#/server/admin/stay-actions'
import type { StayAlertView } from '#/server/admin/stays-work'
import { Button, Card, Cluster, Text, formatSofiaDateTime } from '#/ui'
import { ActionAnswer } from './ActionAnswer'
import { useStayAction } from './use-stay-action'

export function StayAlerts({
  alerts,
}: {
  readonly alerts: readonly StayAlertView[]
}) {
  const action = useStayAction()
  if (alerts.length === 0 && action.answer === null) return null
  return (
    <Card
      as="section"
      tone="sheet"
      title="Open alerts"
      titleLevel={2}
      className="stay-alerts"
    >
      <ul className="stay-alerts__list">
        {alerts.map((alert) => (
          <li
            key={alert.id}
            className="stay-alerts__item"
            data-severity={alert.severity}
          >
            <p className="stay-alerts__title">
              <span className="stay-alerts__severity">
                {alert.severity === 'urgent' ? 'Urgent' : 'Normal'}
              </span>{' '}
              {alert.title}
            </p>
            <p className="stay-alerts__when">
              Raised {formatSofiaDateTime(new Date(alert.createdAt), 'en')}
              {alert.acknowledgedAt
                ? `; acknowledged ${formatSofiaDateTime(new Date(alert.acknowledgedAt), 'en')}`
                : ''}
            </p>
            {alert.canResolve ? null : (
              <Text size="sm" tone="soft">
                Clears by itself when fixed.
              </Text>
            )}
            {alert.canAcknowledge || alert.canResolve ? (
              <Cluster gap="sm">
                {alert.canAcknowledge ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="check"
                    isLoading={action.busy === alert.id}
                    onClick={() =>
                      action.run(alert.id, () =>
                        acknowledgeStayAlertFn({ data: { alertId: alert.id } }),
                      )
                    }
                  >
                    Acknowledge
                  </Button>
                ) : null}
                {alert.canResolve ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="check"
                    isLoading={action.busy === `resolve-${alert.id}`}
                    onClick={() =>
                      action.run(`resolve-${alert.id}`, () =>
                        resolveStayAlertFn({ data: { alertId: alert.id } }),
                      )
                    }
                  >
                    Resolve
                  </Button>
                ) : null}
              </Cluster>
            ) : null}
          </li>
        ))}
      </ul>
      <ActionAnswer answer={action.answer} />
    </Card>
  )
}
