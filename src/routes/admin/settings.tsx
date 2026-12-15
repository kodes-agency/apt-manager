// Settings: every owner-editable key in groups, the house rules, the access points, each apartment's ЕСТИ fields,
// which outside services this deployment has set up (names only: keys and addresses live in the server's
// environment), and "Send a test alert" for the alert channels.
import { Link, createFileRoute } from '@tanstack/react-router'
import { getAccessPointsView } from '#/server/admin/access-points'
import {
  getApartmentEstiView,
  getApartmentWifiFn,
} from '#/server/admin/apartments'
import { getSettingsView } from '#/server/admin/settings'
import { Card, FactList, Heading, Icon, Stack, buttonClassName } from '#/ui'
import { AccessPointsPanel } from './-ops/AccessPointsPanel'
import { ApartmentEstiPanel } from './-ops/ApartmentEstiPanel'
import { ApartmentWifiPanel } from './-ops/ApartmentWifiPanel'
import { HouseRulesForm } from './-ops/HouseRulesForm'
import { SettingsGroupForm } from './-ops/SettingsGroupForm'
import { TestAlertPanel } from './-ops/TestAlertPanel'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

export const Route = createFileRoute('/admin/settings')({
  loader: async () => {
    const [settings, accessPoints, apartments, wifi] = await Promise.all([
      getSettingsView(),
      getAccessPointsView(),
      getApartmentEstiView(),
      getApartmentWifiFn(),
    ])
    return { settings, accessPoints, apartments, wifi }
  },
  head: () => ({ meta: [{ title: 'Settings · admin' }] }),
  component: Settings,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function Settings() {
  const { settings, accessPoints, apartments, wifi } = Route.useLoaderData()
  return (
    <Stack gap="xl">
      <Stack as="section" gap="md" labelledBy="settings-heading">
        <header className="owner-page-title">
          <Heading level={1} id="settings-heading" kicker="Property">
            Settings
          </Heading>
          <Link
            to="/admin/notifications"
            className={buttonClassName({ variant: 'secondary', size: 'sm' })}
          >
            <Icon name="phone" /> Notifications
          </Link>
        </header>
      </Stack>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <details>
            <summary>Jump to a setting</summary>
            <SettingsLinks />
          </details>
          <div className="settings-index">
            <SettingsLinks />
          </div>
        </nav>
        <Stack gap="lg">
          <ApartmentWifiPanel apartments={wifi} />
          <div id="property-access">
            <AccessPointsPanel view={accessPoints} />
          </div>
          {settings.groups.map((group) => (
            <div id={'setting-' + group.id} key={group.id}>
              <SettingsGroupForm group={group} />
            </div>
          ))}
          <div id="house-rules">
            <HouseRulesForm rules={settings.houseRules} />
          </div>
          <div id="apartment-esti">
            <ApartmentEstiPanel apartments={apartments} />
          </div>
          <div id="connections">
            <Card as="section" title="Connections" titleLevel={2}>
              <FactList
                layout="grid"
                facts={settings.connections.map((c) => ({
                  term: c.name,
                  value: `${c.isConfigured ? 'Set up' : 'Not set up'} · ${c.note}`,
                }))}
              />
            </Card>
          </div>
          <div id="test-alert">
            <TestAlertPanel />
          </div>
        </Stack>
      </div>
    </Stack>
  )
}

function SettingsLinks() {
  const { settings } = Route.useLoaderData()
  return (
    <div className="settings-links">
      <a href="#guest-wifi">Guest Wi-Fi</a>
      <a href="#property-access">Access points</a>
      {settings.groups.map((group) => (
        <a key={group.id} href={'#setting-' + group.id}>
          {group.title}
        </a>
      ))}
      <a href="#house-rules">House rules</a>
      <a href="#apartment-esti">Apartment rates</a>
      <a href="#connections">Connections</a>
      <a href="#test-alert">Test alerts</a>
    </div>
  )
}
