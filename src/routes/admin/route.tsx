// Owner app layout. Redirects to sign-in without a session, and to Security if the authenticator app is off (it is
// on from the owner set-up). This only steers the pages: each admin server function checks the session (adminAuth).
import {
  Link,
  Outlet,
  createFileRoute,
  redirect,
  useRouter,
} from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { useState } from 'react'
import { authClient } from '#/platform/auth/client'
import { getAuth } from '#/platform/auth/server'

const SECURITY_PATH = '/admin/security'

const getOwnerStatus = createServerFn({ method: 'GET' }).handler(async () => {
  const session = await getAuth().api.getSession({
    headers: getRequestHeaders(),
  })
  return {
    signedIn: session !== null,
    secondFactorReady: session?.user.twoFactorEnabled === true,
  }
})

export const Route = createFileRoute('/admin')({
  beforeLoad: async ({ location }) => {
    const status = await getOwnerStatus()
    if (!status.signedIn) throw redirect({ to: '/admin/login' })
    if (!status.secondFactorReady && location.pathname !== SECURITY_PATH) {
      throw redirect({ to: SECURITY_PATH })
    }
    return { secondFactorReady: status.secondFactorReady }
  },
  head: () => ({ meta: [{ name: 'robots', content: 'noindex' }] }),
  component: AdminLayout,
})

function AdminLayout() {
  return (
    <div className="admin">
      <header className="admin-header">
        <p className="admin-brand">Elegance Expo · admin</p>
        <nav aria-label="Admin">
          <Link to="/admin" activeOptions={{ exact: true }}>
            Overview
          </Link>
          <Link to="/admin/security">Security</Link>
          <SignOutButton />
        </nav>
      </header>
      <main className="admin-main">
        <Outlet />
      </main>
    </div>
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
      className="link-button"
      onClick={signOut}
      disabled={isBusy}
    >
      Sign out
    </button>
  )
}
