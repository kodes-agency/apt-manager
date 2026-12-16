// Owner app layout. Redirects to sign-in without a session, and to Security if the authenticator app is off (it is
// on from the owner set-up) unless OWNER_SECOND_FACTOR=off, which a banner then points out on every page. This only
// steers the pages: each admin server function checks the session (adminAuth).
// The shell carries the navigation (AdminNav), the open urgent alert count, job health, and a banner while no alert
// channel is set up, all from one admin server function that runs on every navigation.
import { Outlet, createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { authClient } from '#/platform/auth/client'
import { getAdminLayout } from '#/server/admin/layout'
import type { AdminLayoutView } from '#/server/admin/layout-work'
import { Icon, Notice, PageShell, Stack } from '#/ui'
import { JobHealth } from './-ops/JobHealth'
import { requireOwner } from './-owner-status'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'
import { AdminNav } from './-shared/AdminNav'
import { OwnerDevice } from './-shared/OwnerDevice'
import { MissingSetupNotice } from './-shared/MissingSetupNotice'
import { OwnerBrand } from './-shared/OwnerBrand'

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
  const refreshedAt = Route.useMatch({ select: (match) => match.updatedAt })
  const { secondFactorOff } = Route.useRouteContext()
  return (
    <PageShell
      variant="admin"
      brand={<OwnerBrand />}
      brandNote="Owner"
      navLabel="Admin"
      languageSwitch={
        layout ? (
          <JobHealth jobs={layout.jobs} staleJobs={layout.staleJobs} />
        ) : undefined
      }
      nav={
        <AdminNav
          urgentAlerts={layout?.urgentAlerts ?? 0}
          openProblems={layout?.openProblems ?? 0}
          signOut={<SignOutButton />}
        />
      }
    >
      <Stack gap="lg">
        {layout ? (
          <OwnerDevice
            open={layout.openAlerts}
            refreshedAt={refreshedAt}
            pushEnabled={layout.hasOwnerPush}
          />
        ) : null}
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
          Set up Telegram or email in the server settings for reliable delivery
          even when phone notifications are off.
        </Notice>
      )}
      {layout.undeliveredAlerts > 0 ? (
        <Notice
          tone="warning"
          title={`${layout.undeliveredAlerts} open ${layout.undeliveredAlerts === 1 ? 'alert' : 'alerts'} could not be sent`}
          announce="none"
        >
          Telegram and email couldn’t deliver them. Review them on the Alerts
          page.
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
    <button type="button" onClick={signOut} disabled={isBusy}>
      <Icon name="exit" />
      <span>Sign out</span>
    </button>
  )
}
