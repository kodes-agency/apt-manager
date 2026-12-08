// Whether the owner is signed in with the second factor on. Shared by the admin layout and the pages outside it
// that still need the owner (the component gallery). The '-' prefix keeps the router from reading it as a route.
import { redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { ownerPageGate } from '#/platform/auth/owner-access'
import type { OwnerStatus } from '#/platform/auth/owner-access'
import { getAuth, isSecondFactorRequired } from '#/platform/auth/server'

export const SECURITY_PATH = '/admin/security'

export const getOwnerStatus = createServerFn({ method: 'GET' }).handler(
  async (): Promise<OwnerStatus> => {
    const session = await getAuth().api.getSession({
      headers: getRequestHeaders(),
    })
    // While the second factor is switched off the plugin is left out, so the session does not declare the field.
    const user = session?.user
    return {
      signedIn: session !== null,
      secondFactorReady:
        user !== undefined &&
        'twoFactorEnabled' in user &&
        user.twoFactorEnabled === true,
      secondFactorOff: !isSecondFactorRequired(),
    }
  },
)

export interface OwnerRouteContext {
  readonly secondFactorReady: boolean
  readonly secondFactorOff: boolean
  /** The admin functions answer: the authenticator app is on, or switched off on this server. */
  readonly canUseAdmin: boolean
}

/**
 * Redirects to sign-in without a session, and to Security if the authenticator app is off (unless it is switched
 * off on this server). This only steers the pages: each admin server function checks the session itself (adminAuth).
 */
export async function requireOwner(
  pathname: string,
): Promise<OwnerRouteContext> {
  const status = await getOwnerStatus()
  const gate = ownerPageGate(status)
  if (gate === 'sign_in') throw redirect({ to: '/admin/login' })
  if (gate === 'security_only' && pathname !== SECURITY_PATH) {
    throw redirect({ to: SECURITY_PATH })
  }
  return {
    secondFactorReady: status.secondFactorReady,
    secondFactorOff: status.secondFactorOff,
    canUseAdmin: gate === 'open',
  }
}
