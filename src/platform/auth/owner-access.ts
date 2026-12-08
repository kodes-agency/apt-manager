// Who may use the admin: the owner's session, and only once the authenticator app is set up, so a stolen
// password alone opens nothing. OWNER_SECOND_FACTOR=off (testing only) lets the password alone in. Pure; adminAuth
// (admin-auth.ts) and requireOwner (routes/admin/-owner-status.ts) apply it.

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

export interface OwnerAccessPolicy {
  /** False while OWNER_SECOND_FACTOR=off: a password-only session is let in. */
  readonly requireSecondFactor: boolean
}

const SECOND_FACTOR_REQUIRED: OwnerAccessPolicy = { requireSecondFactor: true }

export function checkOwnerAccess(
  session: SessionLike | null,
  policy: OwnerAccessPolicy = SECOND_FACTOR_REQUIRED,
): OwnerAccess {
  if (!session) return { ok: false, reason: 'no_session' }
  if (policy.requireSecondFactor && session.user.twoFactorEnabled !== true) {
    return { ok: false, reason: 'second_factor_missing' }
  }
  return { ok: true, owner: { id: session.user.id, email: session.user.email } }
}

export interface OwnerStatus {
  readonly signedIn: boolean
  /** The authenticator app is on for the account. */
  readonly secondFactorReady: boolean
  /** OWNER_SECOND_FACTOR=off on this server: the password alone opens the admin. */
  readonly secondFactorOff: boolean
}

/** Where the admin pages send the owner: sign-in, only the Security page, or anywhere. */
export type OwnerPageGate = 'sign_in' | 'security_only' | 'open'

export function ownerPageGate(status: OwnerStatus): OwnerPageGate {
  if (!status.signedIn) return 'sign_in'
  if (status.secondFactorReady || status.secondFactorOff) return 'open'
  return 'security_only'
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
