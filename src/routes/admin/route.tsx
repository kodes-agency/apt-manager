// Owner app layout. Redirects to sign-in without a session, and to Security if the authenticator app is off (it is
// on from the owner set-up) unless OWNER_SECOND_FACTOR=off, which a banner then points out on every page. This only
// steers the pages: each admin server function checks the session (adminAuth).
// The header carries the navigation, the open urgent alert count, job health, and a banner while no alert channel
// is set up (alerts review A10), all from one admin server function that runs on every navigation.
import {
  Link,
  Outlet,
  createFileRoute,
  useRouter,
} from '@tanstack/react-router'
import { useState } from 'react'
import { authClient } from '#/platform/auth/client'
import { getAdminLayout } from '#/server/admin/layout'
import type { AdminLayoutView } from '#/server/admin/layout-work'
import {
  Notice,
  PageShell,
  Stack,
  VisuallyHidden,
  buttonClassName,
  cx,
} from '#/ui'
import { JobHealth } from './-ops/JobHealth'
import { requireOwner } from './-owner-status'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'
import { MissingSetupNotice } from './-shared/MissingSetupNotice'

export const Route = createFileRoute('/admin')({
  beforeLoad: ({ location }) => requireOwner(location.pathname),
  // Without the authenticator app the admin functions refuse everything, so the layout has no data to show.
  loader: ({ context }): Promise<AdminLayoutView | null> =>
    context.canUseAdmin ? getAdminLayout() : Promise.resolve(null),
  head: () => ({ meta: [{ name: 'robots', content: 'noindex' }] }),
  component: AdminLayout,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function AdminLayout() {
  const layout = Route.useLoaderData()
  const { secondFactorOff } = Route.useRouteContext()
  return (
    <PageShell
      variant="admin"
      brand="Elegance Expo"
      brandNote="Ledger"
      navLabel="Admin"
      languageSwitch={
        layout ? (
          <JobHealth jobs={layout.jobs} staleJobs={layout.staleJobs} />
        ) : undefined
      }
      nav={
        <>
          <Link to="/admin" activeOptions={{ exact: true }}>
            Stays
          </Link>
          <Link to="/admin/alerts">
            Alerts
            {layout && layout.urgentAlerts > 0 ? (
              <span className="ops-badge">
                {layout.urgentAlerts}
                <VisuallyHidden> urgent open</VisuallyHidden>
              </span>
            ) : null}
          </Link>
          <Link to="/admin/problems">
            Problems
            {layout && layout.openProblems > 0 ? (
              <span className="ops-badge">
                {layout.openProblems}
                <VisuallyHidden> open</VisuallyHidden>
              </span>
            ) : null}
          </Link>
          <Link to="/admin/esti">ЕСТИ</Link>
          <Link to="/admin/guides">Guides</Link>
          <Link to="/admin/settings">Settings</Link>
          <Link to="/admin/security">Security</Link>
          <SignOutButton />
        </>
      }
    >
      <Stack gap="lg">
        {secondFactorOff ? <SecondFactorOffNotice /> : null}
        <LayoutNotices layout={layout} />
        <MissingSetupNotice layout={layout} />
        <Outlet />
      </Stack>
    </PageShell>
  )
}

function SecondFactorOffNotice() {
  return (
    <Notice
      tone="danger"
      title="Sign-in asks for the password only"
      announce="none"
    >
      The authenticator app is switched off on this server (OWNER_SECOND_FACTOR
      is off), so the password alone opens the admin. Use it for testing only:
      remove the variable to switch the app back on.
    </Notice>
  )
}

function LayoutNotices({
  layout,
}: {
  readonly layout: AdminLayoutView | null
}) {
  if (layout === null) return null
  const hasNotice = !layout.hasAlertChannel || layout.undeliveredAlerts > 0
  if (!hasNotice) return null
  return (
    <Stack gap="sm">
      {layout.hasAlertChannel ? null : (
        <Notice
          tone="danger"
          title="No alert channel is set up"
          announce="none"
        >
          Telegram and email are both missing, so no alert reaches you. Add the
          email or Telegram settings to the server, then check the Settings
          page.
        </Notice>
      )}
      {layout.undeliveredAlerts > 0 ? (
        <Notice
          tone="warning"
          title={`${layout.undeliveredAlerts} open ${layout.undeliveredAlerts === 1 ? 'alert' : 'alerts'} could not be sent`}
          announce="none"
        >
          No channel took them. They are on the Alerts page.
        </Notice>
      ) : null}
    </Stack>
  )
}

function SignOutButton() {
  const router = useRouter()
  const [isBusy, setIsBusy] = useState(false)
  const signOut = async () => {
    setIsBusy(true)
    await authClient.signOut()
    await router.navigate({ to: '/admin/login' })
  }
  return (
    <button
      type="button"
      className={cx(
        buttonClassName({ variant: 'quiet', size: 'sm' }),
        'ui-shell__nav-end',
      )}
      onClick={signOut}
      disabled={isBusy}
    >
      Sign out
    </button>
  )
}
