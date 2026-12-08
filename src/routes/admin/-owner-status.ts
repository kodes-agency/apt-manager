// Whether the owner is signed in with the second factor on. Shared by the admin layout and the pages outside it
// that still need the owner (the component gallery). The '-' prefix keeps the router from reading it as a route.
import { redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { getAuth } from '#/platform/auth/server'

export const SECURITY_PATH = '/admin/security'

export const getOwnerStatus = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await getAuth().api.getSession({
      headers: getRequestHeaders(),
    })
    return {
      signedIn: session !== null,
      secondFactorReady: session?.user.twoFactorEnabled === true,
    }
  },
)

/**
 * Redirects to sign-in without a session, and to Security if the authenticator app is off. This only steers the
 * pages: each admin server function checks the session itself (adminAuth).
 */
export async function requireOwner(pathname: string): Promise<{
  secondFactorReady: boolean
}> {
  const status = await getOwnerStatus()
  if (!status.signedIn) throw redirect({ to: '/admin/login' })
  if (!status.secondFactorReady && pathname !== SECURITY_PATH) {
    throw redirect({ to: SECURITY_PATH })
  }
  return { secondFactorReady: status.secondFactorReady }
}
