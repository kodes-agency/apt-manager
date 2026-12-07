// Who may use the admin: the owner's session, and only once the authenticator app is set up, so a stolen
// password alone opens nothing. Pure; the middleware in owner-middleware.ts applies it.

export type OwnerAccessRefusal = 'no_session' | 'second_factor_missing'

export interface Owner {
  readonly id: string
  readonly email: string
}

export type OwnerAccess =
  | { readonly ok: true; readonly owner: Owner }
  | { readonly ok: false; readonly reason: OwnerAccessRefusal }

interface SessionLike {
  readonly user: {
    readonly id: string
    readonly email: string
    readonly twoFactorEnabled?: boolean | null
  }
}

export function checkOwnerAccess(session: SessionLike | null): OwnerAccess {
  if (!session) return { ok: false, reason: 'no_session' }
  if (session.user.twoFactorEnabled !== true) {
    return { ok: false, reason: 'second_factor_missing' }
  }
  return { ok: true, owner: { id: session.user.id, email: session.user.email } }
}

const REFUSALS: Readonly<
  Record<OwnerAccessRefusal, { status: number; message: string }>
> = {
  no_session: { status: 401, message: 'Owner sign-in required' },
  second_factor_missing: {
    status: 403,
    message: 'Set up the authenticator app first',
  },
}

/** Thrown by admin server functions; TanStack Start answers with its `status`. */
export class OwnerAccessError extends Error {
  readonly status: number
  readonly reason: OwnerAccessRefusal

  constructor(reason: OwnerAccessRefusal) {
    super(REFUSALS[reason].message)
    this.name = 'OwnerAccessError'
    this.reason = reason
    this.status = REFUSALS[reason].status
  }
}
