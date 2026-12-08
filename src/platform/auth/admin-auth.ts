// Session check for admin server functions (P0.4 check 6). The check runs on the server for every call, so a
// request to /_serverFn/<id> from anywhere (a guest page, curl) without the owner's session is refused.
import { createMiddleware } from '@tanstack/react-start'
import {
  getRequestHeaders,
  setResponseStatus,
} from '@tanstack/react-start/server'
import { OwnerAccessError, checkOwnerAccess } from './owner-access'
import { getAuth, isSecondFactorRequired } from './server'

export const adminAuth = createMiddleware({ type: 'function' }).server(
  async ({ next }) => {
    const session = await getAuth().api.getSession({
      headers: getRequestHeaders(),
    })
    const access = checkOwnerAccess(session, {
      requireSecondFactor: isSecondFactorRequired(),
    })
    if (!access.ok) {
      const error = new OwnerAccessError(access.reason)
      // Errors thrown inside a server function travel in the body; without this the reply would be a 200.
      setResponseStatus(error.status)
      throw error
    }
    return next({ context: { owner: access.owner } })
  },
)
