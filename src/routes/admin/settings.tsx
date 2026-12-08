// Settings: every owner-editable key in groups, the house rules, the access points, each apartment's ЕСТИ fields,
// which outside services this deployment has set up (names only: keys and addresses live in the server's
// environment), and "Send a test alert" for the alert channels.
import { createFileRoute } from '@tanstack/react-router'
import { getAccessPointsView } from '#/server/admin/access-points'
import { getApartmentEstiView } from '#/server/admin/apartments'
import { getSettingsView } from '#/server/admin/settings'
import { Card, FactList, Heading, Lede, Stack } from '#/ui'
import { AccessPointsPanel } from './-ops/AccessPointsPanel'
import { ApartmentEstiPanel } from './-ops/ApartmentEstiPanel'
import { HouseRulesForm } from './-ops/HouseRulesForm'
import { SettingsGroupForm } from './-ops/SettingsGroupForm'
import { TestAlertPanel } from './-ops/TestAlertPanel'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

export const Route = createFileRoute('/admin/settings')({
  loader: async () => {
    const [settings, accessPoints, apartments] = await Promise.all([
      getSettingsView(),
      getAccessPointsView(),
      getApartmentEstiView(),
    ])
    return { settings, accessPoints, apartments }
  },
  head: () => ({ meta: [{ title: 'Settings · admin' }] }),
  component: Settings,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function Settings() {
  const { settings, accessPoints, apartments } = Route.useLoaderData()
  return (
    <Stack gap="xl">
      <Stack as="section" gap="md" labelledBy="settings-heading">
        <Heading level={1} id="settings-heading" kicker="Property">
          Settings
        </Heading>
        <Lede>
          Times, thresholds and texts. A change applies at the next run of the
          jobs.
        </Lede>
      </Stack>
      <AccessPointsPanel view={accessPoints} />
      {settings.groups.map((group) => (
        <SettingsGroupForm key={group.id} group={group} />
      ))}
      <HouseRulesForm rules={settings.houseRules} />
      <ApartmentEstiPanel apartments={apartments} />
      <Card as="section" title="Connections" titleLevel={2}>
        <FactList
          layout="grid"
          facts={settings.connections.map((c) => ({
            term: c.name,
            value: `${c.isConfigured ? 'Set up' : 'Not set up'} · ${c.note}`,
          }))}
        />
      </Card>
      <TestAlertPanel />
    </Stack>
  )
}
