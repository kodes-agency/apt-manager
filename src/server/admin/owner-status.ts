// Whether the caller is signed in as the owner, and whether the second factor is ready or switched off. The one
// server function in src/server/admin/ without adminAuth: the sign-in page and the admin layout call it to learn
// whether there is a session, so it must answer before there is one (it is listed in PUBLIC_SERVER_FNS). It returns
// three booleans about the caller's own session and no other data. The page side (requireOwner) is in
// src/routes/admin/-owner-status.ts.
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import type { OwnerStatus } from '#/platform/auth/owner-access'
import { getAuth, isSecondFactorRequired } from '#/platform/auth/server'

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
