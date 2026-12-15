// Whether the owner is signed in with the second factor on, as the pages use it: shared by the admin layout and the
// pages outside it that still need the owner (the component gallery). The server function that answers it is in
// src/server/admin/owner-status.ts. The '-' prefix keeps the router from reading it as a route.
import { redirect } from '@tanstack/react-router'
import { ownerPageGate } from '#/platform/auth/owner-access'
import { getOwnerStatus } from '#/server/admin/owner-status'
import { ownerReturnPath } from '#/shared/owner-links'

export const SECURITY_PATH = '/admin/security'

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
  if (gate === 'sign_in') {
    const next = ownerReturnPath(pathname)
    throw redirect({ to: '/admin/login', search: next ? { next } : {} })
  }
  if (gate === 'security_only' && pathname !== SECURITY_PATH) {
    throw redirect({ to: SECURITY_PATH })
  }
  return {
    secondFactorReady: status.secondFactorReady,
    secondFactorOff: status.secondFactorOff,
    canUseAdmin: gate === 'open',
  }
}
