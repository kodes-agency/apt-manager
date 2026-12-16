// Typed environment, checked once at first use. Errors name the variables, never their values.
import { z } from 'zod'
import { AWS_REGION_FORMAT } from './aws-region'
import { logWarnFields } from './log'

const MIN_SECRET_LENGTH = 32

/** True for an http(s) origin with nothing after the host (no path, not even a trailing slash). */
function isBareOrigin(value: string): boolean {
  try {
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) && url.origin === value
  } catch {
    return false
  }
}

// 32 bytes as hex, the output of `openssl rand -hex 32`.
const DATA_KEY_HEX = /^[0-9a-fA-F]{64}$/
const DATA_KEY_ID = /^v[1-9]\d*$/
const dataKeyHex = z.string().regex(DATA_KEY_HEX, 'must be 64 hex characters')

const LOCAL_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
])
// Railway's private network runs over encrypted WireGuard tunnels.
const PRIVATE_HOST_SUFFIX = '.railway.internal'
// sslmode values with which node-postgres always encrypts. 'no-verify' skips the certificate check and is accepted
// only for owner scripts run from a laptop through Railway's TCP proxy (its certificate is self-signed); the app
// itself uses the private network (.railway.internal) and never needs it.
const ENCRYPTED_SSL_MODES: ReadonlySet<string> = new Set([
  'require',
  'verify-ca',
  'verify-full',
  'no-verify',
])

/**
 * Whether the URL's query holds nothing but one `sslmode`. node-postgres parses the URL its own way: a `host` key
 * replaces the host this check reads, and of two `sslmode` keys it takes the last one, so either would let an
 * unencrypted connection through.
 */
function hasOnlyOneSslMode(url: URL): boolean {
  const keys = [...url.searchParams.keys()]
  return keys.length <= 1 && keys.every((key) => key === 'sslmode')
}

/** A local or Railway-private database, or any other host with an sslmode that always encrypts. */
function isEncryptedOrPrivate(value: string): boolean {
  try {
    const url = new URL(value)
    if (!hasOnlyOneSslMode(url)) return false
    if (LOCAL_HOSTS.has(url.hostname)) return true
    if (url.hostname.endsWith(PRIVATE_HOST_SUFFIX)) return true
    return ENCRYPTED_SSL_MODES.has(url.searchParams.get('sslmode') ?? '')
  } catch {
    return false
  }
}

/**
 * The admin origin: https, except on this machine (`pnpm dev`, http://localhost:3000), because the session cookie
 * and passkeys depend on it and plain http elsewhere would send the cookie in the clear.
 */
function isAuthOrigin(value: string): boolean {
  if (!isBareOrigin(value)) return false
  const url = new URL(value)
  return url.protocol === 'https:' || LOCAL_HOSTS.has(url.hostname)
}

/** The admin URL also serves as the VAPID contact. Local development
 * origins are unsuitable even when the browser considers them secure. */
export function supportsPushOrigin(origin: string): boolean {
  const url = new URL(origin)
  return url.protocol === 'https:' && !LOCAL_HOSTS.has(url.hostname)
}

const MIN_TOKEN_LENGTH = 20
const MIN_SWITCHBOT_SECRET_LENGTH = 16
// '<bot id>:<35 characters>' as BotFather issues it.
const TELEGRAM_BOT_TOKEN_FORMAT = /^[0-9]{5,12}:[A-Za-z0-9_-]{30,64}$/
// A user or group chat id (groups are negative).
const TELEGRAM_CHAT_ID_FORMAT = /^-?[0-9]{1,20}$/
const RESEND_API_KEY_FORMAT = /^re_[A-Za-z0-9_]{16,}$/
const ACCESS_CODE_PREFIX_FORMAT = /^[a-z][a-z0-9-]{1,10}-$/

/** The production door-code prefix (architecture 7.3, "Code name"); container-config.ts reuses it. */
export const PRODUCTION_CODE_PREFIX = 'aptm-p-'
/** The value Railway injects as RAILWAY_ENVIRONMENT_NAME in the production environment. */
export const PRODUCTION_ENVIRONMENT_NAME = 'production'

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

const databaseUrlSchema = z
  .string()
  .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL')
  .refine(
    isEncryptedOrPrivate,
    'must be local, Railway-private, or set an encrypting sslmode, with no query parameter but one sslmode',
  )

/**
 * DATABASE_URL for an owner script, checked by the app's rule. The scripts run from a laptop over the internet, where a
 * URL without an sslmode would send the password and the data in the clear. The error names the rule, never the value.
 */
export function scriptDatabaseUrl(value: string | undefined): string {
  const parsed = databaseUrlSchema.safeParse(value)
  if (!parsed.success) {
    throw new Error(
      'Set DATABASE_URL to the postgres:// URL of the database: local, Railway-private, or with ?sslmode=no-verify (or another encrypting sslmode), and no other query parameter',
    )
  }
  return parsed.data
}

const envSchema = z.object({
  DATABASE_URL: databaseUrlSchema,
  BEDS24_WEBHOOK_SECRET: z
    .string()
    .min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`),
  // Signs session cookies and encrypts the TOTP secrets and recovery codes (openssl rand -hex 32).
  BETTER_AUTH_SECRET: z
    .string()
    .min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`),
  // The origin the owner signs in on, e.g. https://admin.example.test. Passkeys are bound to
  // its host name, so a new domain means registering the passkey again.
  BETTER_AUTH_URL: z
    .string()
    .refine(
      isAuthOrigin,
      'must be an https origin without a path (http only for localhost)',
    ),
  // An old link may be recognised here. This site never gains auth or CSRF trust.
  PREVIOUS_ADMIN_ORIGIN: z.string().refine(isAuthOrigin).optional(),
  // The AES-256-GCM key for the *_enc columns (openssl rand -hex 32). Losing it makes every stored ID unreadable.
  DATA_KEY_V1: z.string().regex(DATA_KEY_HEX, 'must be 64 hex characters'),
  // Key rotation: more data keys (up to v9), which of them encrypts new values (default v1), and the ЕСТИ row-hash
  // key pinned to a value (default: derived from DATA_KEY_V1). Stored values name their own key, so every key that
  // still has values must stay set. See keyRingFromEnv and rowHashKeyFromEnv in platform/crypto.
  DATA_KEY_V2: dataKeyHex.optional(),
  DATA_KEY_V3: dataKeyHex.optional(),
  DATA_KEY_V4: dataKeyHex.optional(),
  DATA_KEY_V5: dataKeyHex.optional(),
  DATA_KEY_V6: dataKeyHex.optional(),
  DATA_KEY_V7: dataKeyHex.optional(),
  DATA_KEY_V8: dataKeyHex.optional(),
  DATA_KEY_V9: dataKeyHex.optional(),
  DATA_KEY_CURRENT: z
    .string()
    .regex(DATA_KEY_ID, 'must look like v2 (a DATA_KEY_V<n> that is set)')
    .optional(),
  ROW_HASH_KEY: dataKeyHex.optional(),

  // Set by Railway itself in every running service ('production', 'staging'), never by hand; absent locally, in CI and
  // in the e2e build (which also runs with NODE_ENV=production, so NODE_ENV cannot tell the environments apart).
  // The safety rules that must not depend on a variable someone can copy or lose are keyed on it (checkedEnvSchema).
  RAILWAY_ENVIRONMENT_NAME: z.string().optional(),

  // Integrations: optional until each one is switched on. Without its variables an integration is left out (null),
  // never replaced by a fake: the step that needs it is skipped and logged (container.ts).
  // The long-lived Beds24 refresh token (from the invite code); access tokens are made from it and cached.
  BEDS24_REFRESH_TOKEN: z.string().min(MIN_TOKEN_LENGTH).optional(),
  SWITCHBOT_TOKEN: z.string().min(MIN_TOKEN_LENGTH).optional(),
  SWITCHBOT_SECRET: z.string().min(MIN_SWITCHBOT_SECRET_LENGTH).optional(),
  // Optional media never prevents guests checking in. The bucket adapter and
  // container validate the complete destination before enabling any requests.
  GUIDE_PHOTO_BUCKET: z.string().optional(),
  GUIDE_PHOTO_ENDPOINT: z.string().optional(),
  GUIDE_PHOTO_REGION: z.string().optional(),
  GUIDE_PHOTO_ACCESS_KEY_ID: z.string().optional(),
  GUIDE_PHOTO_SECRET_ACCESS_KEY: z.string().optional(),
  TELEGRAM_BOT_TOKEN: z.string().regex(TELEGRAM_BOT_TOKEN_FORMAT).optional(),
  TELEGRAM_CHAT_ID: z.string().regex(TELEGRAM_CHAT_ID_FORMAT).optional(),
  RESEND_API_KEY: z.string().regex(RESEND_API_KEY_FORMAT).optional(),
  // Explicit, restricted credentials only. Never fall back to ambient AWS credentials.
  ALERT_AWS_REGION: z.string().regex(AWS_REGION_FORMAT).optional(),
  ALERT_AWS_ACCESS_KEY_ID: z
    .string()
    .regex(/^AKIA[A-Z0-9]{16}$/)
    .optional(),
  ALERT_AWS_SECRET_ACCESS_KEY: z
    .string()
    .regex(/^[A-Za-z0-9+/=]{40}$/)
    .optional(),
  HEALTHCHECK_CLOUDWATCH: z.enum(['on', 'off']).optional(),
  // Sender verified by the selected provider and the owner's inbox.
  ALERT_EMAIL_FROM: z.email().optional(),
  ALERT_EMAIL_TO: z.email().optional(),
  // The external monitor's ping URL (https only), called after each successful 5-minute job.
  HEALTHCHECK_PING_URL: z.string().refine(isHttpsUrl).optional(),
  // Prefix of every door-code name this environment owns (production 'aptm-p-', local 'aptm-d-'); only codes with
  // this prefix are ever changed or deleted on the keypads.
  ACCESS_CODE_PREFIX: z.string().regex(ACCESS_CODE_PREFIX_FORMAT).optional(),
  // The property-branded origin guest links use (decision 79), e.g. https://stay.example.com.
  GUEST_ORIGIN: z.string().refine(isBareOrigin).optional(),
  // 'off' lets the owner's password alone open the admin, for testing only (staging without SwitchBot or Beds24 keys).
  // Unset or 'on' asks for the authenticator app or a recovery code after the password. Only these two values, so a
  // typo cannot switch it off.
  OWNER_SECOND_FACTOR: z.enum(['on', 'off']).optional(),
  // Deliberate pauses, for keypad work or a guest-message problem: 'off' stops that automation and its step reports
  // "paused" (not a failure, not a stale job); unset or 'on' runs it. Only these two values, so a typo cannot pause.
  // DOOR_CODES pauses all scheduled SwitchBot work. GUEST_MESSAGES pauses chat sent by the app.
  DOOR_CODES: z.enum(['on', 'off']).optional(),
  GUEST_MESSAGES: z.enum(['on', 'off']).optional(),
  // Opt in to posting initial guest links through the booking API instead of relying on a Beds24 template.
  GUEST_LINK_CHAT: z.enum(['on', 'off']).optional(),
  // Read only to refuse it (see checkedEnvSchema): Better Auth reads it on its own and then ignores the secret the app
  // passes, BETTER_AUTH_SECRET (and the derived one while OWNER_SECOND_FACTOR=off).
  BETTER_AUTH_SECRETS: z.string().optional(),
})

/** Variables that only work together: either all set or none. */
const ENV_PAIRS: ReadonlyArray<readonly [EnvKey, EnvKey]> = [
  ['SWITCHBOT_TOKEN', 'SWITCHBOT_SECRET'],
  ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'],
  ['ALERT_EMAIL_FROM', 'ALERT_EMAIL_TO'],
  ['ALERT_AWS_ACCESS_KEY_ID', 'ALERT_AWS_SECRET_ACCESS_KEY'],
  ['ALERT_AWS_ACCESS_KEY_ID', 'ALERT_AWS_REGION'],
]

/**
 * A variable that may only be set when another one is: the SwitchBot credentials can change and delete door codes,
 * so they need this environment's code prefix (without it a local run could touch production codes).
 */
const ENV_REQUIRES: ReadonlyArray<readonly [EnvKey, EnvKey]> = [
  ['RESEND_API_KEY', 'ALERT_EMAIL_FROM'],
  ['RESEND_API_KEY', 'ALERT_EMAIL_TO'],
  ['SWITCHBOT_TOKEN', 'ACCESS_CODE_PREFIX'],
  // Without the guest origin no link can be issued, and a booking imported meanwhile never gets one later.
  ['BEDS24_REFRESH_TOKEN', 'GUEST_ORIGIN'],
]

type CheckedEnv = z.infer<typeof envSchema>

const SAYS_WHY = 'saysWhy'

function refuse(
  context: z.RefinementCtx,
  variable: EnvKey,
  message: string,
): void {
  context.addIssue({ code: 'custom', path: [variable], message })
}

/** Like refuse, but the start-up error shows the reason too: only for fixed text that names no value. */
function refuseSayingWhy(
  context: z.RefinementCtx,
  variable: EnvKey,
  message: string,
): void {
  context.addIssue({
    code: 'custom',
    path: [variable],
    message,
    params: { [SAYS_WHY]: true },
  })
}

/**
 * Credentials that reach the real world: with either one, the admin area can hand out a working door code or show a
 * real guest's booking, so it needs more than a password whatever the environment is called.
 */
const LIVE_CREDENTIALS: ReadonlyArray<readonly [EnvKey, string]> = [
  ['SWITCHBOT_TOKEN', 'real door codes'],
  ['BEDS24_REFRESH_TOKEN', 'real bookings'],
]

/** The second factor may be off only where nothing real sits behind the password. */
function checkSecondFactor(
  env: CheckedEnv,
  context: z.RefinementCtx,
  isProductionLike: boolean,
): void {
  if (env.OWNER_SECOND_FACTOR !== 'off') return
  if (isProductionLike) {
    refuse(
      context,
      'OWNER_SECOND_FACTOR',
      'must not be off in the production environment',
    )
    return
  }
  const live = LIVE_CREDENTIALS.find(([key]) => env[key] !== undefined)
  if (live !== undefined) {
    const [key, reach] = live
    refuseSayingWhy(
      context,
      'OWNER_SECOND_FACTOR',
      `must not be off while ${key} is set: it reaches ${reach}`,
    )
  }
}

/**
 * The rules that keep one environment from acting as another. Both signals are independent: Railway's own
 * environment name, and the door-code prefix. `off` is refused in production, wherever the production prefix is, and
 * wherever live SwitchBot or Beds24 credentials are.
 * On Railway the production prefix belongs to the production environment and to nothing else: a staging service with
 * it would delete production's door codes as orphans, a production one without it never cleans up.
 */
function checkEnvironmentSafety(
  env: CheckedEnv,
  context: z.RefinementCtx,
): void {
  const name = env.RAILWAY_ENVIRONMENT_NAME
  const isProduction = name === PRODUCTION_ENVIRONMENT_NAME
  const hasProductionPrefix = env.ACCESS_CODE_PREFIX === PRODUCTION_CODE_PREFIX
  checkSecondFactor(env, context, isProduction || hasProductionPrefix)
  if (
    name !== undefined &&
    env.ACCESS_CODE_PREFIX !== undefined &&
    hasProductionPrefix !== isProduction
  ) {
    refuse(
      context,
      'ACCESS_CODE_PREFIX',
      `${PRODUCTION_CODE_PREFIX} must be used in production only`,
    )
  }
}

/** A current key that no DATA_KEY_V<n> backs would start the app unable to write: stop the start instead. */
function checkCurrentDataKey(env: CheckedEnv, context: z.RefinementCtx): void {
  const current = env.DATA_KEY_CURRENT
  if (current === undefined || current === 'v1') return
  const backing = (env as Record<string, string | undefined>)[
    `DATA_KEY_${current.toUpperCase()}`
  ]
  if (backing === undefined) {
    refuse(
      context,
      'DATA_KEY_CURRENT',
      `names ${current}, but DATA_KEY_${current.toUpperCase()} is not set`,
    )
  }
}

function checkAlertProviders(env: CheckedEnv, context: z.RefinementCtx): void {
  const hasAws = env.ALERT_AWS_ACCESS_KEY_ID !== undefined
  const hasEmail =
    env.ALERT_EMAIL_FROM !== undefined || env.ALERT_EMAIL_TO !== undefined
  const cloudwatch = env.HEALTHCHECK_CLOUDWATCH === 'on'
  if (hasEmail && !hasAws && !env.RESEND_API_KEY) {
    refuseSayingWhy(
      context,
      'RESEND_API_KEY',
      'configure Resend or the three ALERT_AWS variables for email',
    )
  }
  if (hasAws && env.RESEND_API_KEY) {
    refuseSayingWhy(context, 'RESEND_API_KEY', 'select only one email provider')
  }
  if (hasAws && !hasEmail && !cloudwatch) {
    refuseSayingWhy(
      context,
      'ALERT_EMAIL_FROM',
      'set both email addresses with SES credentials',
    )
  }
  if (!cloudwatch) return
  if (!hasAws)
    refuse(context, 'ALERT_AWS_ACCESS_KEY_ID', 'required by CloudWatch')
  if (env.HEALTHCHECK_PING_URL)
    refuse(context, 'HEALTHCHECK_PING_URL', 'select only one monitor')
  if (env.RAILWAY_ENVIRONMENT_NAME !== PRODUCTION_ENVIRONMENT_NAME) {
    refuseSayingWhy(
      context,
      'HEALTHCHECK_CLOUDWATCH',
      'only production may publish the job heartbeat',
    )
  }
}

const checkedEnvSchema = envSchema.superRefine((env, context) => {
  checkCurrentDataKey(env, context)
  checkAlertProviders(env, context)
  if (env.BETTER_AUTH_SECRETS !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['BETTER_AUTH_SECRETS'],
      message: 'must not be set: the app signs with BETTER_AUTH_SECRET',
    })
  }
  checkEnvironmentSafety(env, context)
  for (const [variable, required] of ENV_REQUIRES) {
    if (env[variable] !== undefined && env[required] === undefined) {
      context.addIssue({
        code: 'custom',
        path: [required],
        message: `required when ${variable} is set`,
      })
    }
  }
  for (const [first, second] of ENV_PAIRS) {
    if ((env[first] === undefined) !== (env[second] === undefined)) {
      context.addIssue({
        code: 'custom',
        path: [env[first] === undefined ? first : second],
        message: `set together with ${env[first] === undefined ? second : first}`,
      })
    }
  }
})

type EnvKey = keyof z.infer<typeof envSchema>
export type Env = Readonly<z.infer<typeof envSchema>>

/** Every variable the app reads (a test keeps .env.example naming them all). */
export const ENV_KEYS: readonly EnvKey[] = Object.keys(
  envSchema.shape,
) as EnvKey[]

/** The variables with a value: an empty one counts as unset, so clearing it in Railway switches it off. */
function withoutEmpty(
  source: Record<string, string | undefined>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(source).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && entry[1] !== '',
    ),
  )
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = checkedEnvSchema.safeParse(withoutEmpty(source))
  if (!result.success) {
    // Messages may quote the value, so only those marked by refuseSayingWhy are shown.
    const problems = result.error.issues.map((issue) => {
      const variable = issue.path.join('.')
      if (issue.code === 'invalid_type') return `${variable}: missing`
      if (issue.code === 'custom' && issue.params?.[SAYS_WHY] === true)
        return `${variable}: invalid (${issue.message})`
      return `${variable}: invalid`
    })
    throw new Error(`Invalid environment: ${problems.join('; ')}`)
  }
  return Object.freeze(result.data)
}

let cached: Env | null = null

/** The process environment, parsed on first use (not at import, so builds need no secrets). */
export function getEnv(): Env {
  if (cached === null) {
    cached = parseEnv(process.env)
    // Every start says so, so a forgotten test setting shows in the logs (the admin header says so too).
    if (cached.OWNER_SECOND_FACTOR === 'off') {
      logWarnFields('owner_second_factor_off', {
        environment: cached.RAILWAY_ENVIRONMENT_NAME ?? 'local',
      })
    }
  }
  return cached
}
