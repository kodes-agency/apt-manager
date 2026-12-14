// The stop in front of every `record:<vendor>` script: they send real requests, so they run against the staging
// environment's credentials only. A run is refused when Railway says the environment is production, when the code
// prefix is the production one, and when the environment is not named at all (credentials from an unknown place could
// be production's). Pass `RAILWAY_ENVIRONMENT_NAME=staging` (or run through `railway run --environment staging`).
import {
  PRODUCTION_CODE_PREFIX,
  PRODUCTION_ENVIRONMENT_NAME,
} from '#/platform/env'

/** Why the run must not go ahead, or null when it may. */
export function refusalReason(env: NodeJS.ProcessEnv): string | null {
  const name = env.RAILWAY_ENVIRONMENT_NAME?.trim().toLowerCase() ?? ''
  if (name === PRODUCTION_ENVIRONMENT_NAME) {
    return 'RAILWAY_ENVIRONMENT_NAME is production: recordings use staging credentials only'
  }
  if (env.ACCESS_CODE_PREFIX?.trim() === PRODUCTION_CODE_PREFIX) {
    return `ACCESS_CODE_PREFIX is the production prefix (${PRODUCTION_CODE_PREFIX}): recordings use staging credentials only`
  }
  if (name === '') {
    return 'RAILWAY_ENVIRONMENT_NAME is not set: say which environment these credentials belong to (it must not be production)'
  }
  return null
}

/**
 * Whose credentials a recording uses. 'staging' is the staging environment's own account (SwitchBot, Telegram,
 * Resend). 'live' is a vendor with a single account that production uses too, so there is no staging copy: Beds24.
 */
export type RecordingAccount = 'staging' | 'live'

/** The acknowledgement a live-account recording needs on its command line. */
export const LIVE_ACCOUNT_FLAG = '--live-account'

/**
 * Why a live-account recording must not go ahead, or null when it may. The environment-name check above means nothing
 * here (the only token is the live one, wherever it is run from), so the owner says on the command line that they know
 * the run reads the live account.
 */
export function liveAccountRefusal(
  vendor: string,
  args: readonly string[],
): string | null {
  return args.includes(LIVE_ACCOUNT_FLAG)
    ? null
    : `${vendor} has one account, the live one that production uses, and no staging copy: this run reads real bookings from it. Add ${LIVE_ACCOUNT_FLAG} to confirm`
}

/** The `meta.environment` written into each recording: where the replies really came from. */
export function environmentLabel(
  account: RecordingAccount,
  env: NodeJS.ProcessEnv,
): string {
  return account === 'live'
    ? 'live-account'
    : (env.RAILWAY_ENVIRONMENT_NAME ?? 'unknown')
}
