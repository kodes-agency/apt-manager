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
