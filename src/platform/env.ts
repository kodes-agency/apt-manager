// Typed environment, checked once at first use. Errors name the variables, never their values.
import { z } from 'zod'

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

/** A local or Railway-private database, or any other host with an sslmode that always encrypts. */
function isEncryptedOrPrivate(value: string): boolean {
  try {
    const url = new URL(value)
    if (LOCAL_HOSTS.has(url.hostname)) return true
    if (url.hostname.endsWith(PRIVATE_HOST_SUFFIX)) return true
    return ENCRYPTED_SSL_MODES.has(url.searchParams.get('sslmode') ?? '')
  } catch {
    return false
  }
}

const MIN_TOKEN_LENGTH = 20
const MIN_SWITCHBOT_SECRET_LENGTH = 16
// '<bot id>:<35 characters>' as BotFather issues it.
const TELEGRAM_BOT_TOKEN_FORMAT = /^[0-9]{5,12}:[A-Za-z0-9_-]{30,64}$/
// A user or group chat id (groups are negative).
const TELEGRAM_CHAT_ID_FORMAT = /^-?[0-9]{1,20}$/
const RESEND_API_KEY_FORMAT = /^re_[A-Za-z0-9_]{16,}$/
const ACCESS_CODE_PREFIX_FORMAT = /^[a-z][a-z0-9-]{1,10}-$/

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

const envSchema = z.object({
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL')
    .refine(
      isEncryptedOrPrivate,
      'must be local, Railway-private, or set an encrypting sslmode',
    ),
  BEDS24_WEBHOOK_SECRET: z
    .string()
    .min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`),
  // Signs session cookies and encrypts the TOTP secrets and recovery codes (openssl rand -hex 32).
  BETTER_AUTH_SECRET: z
    .string()
    .min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`),
  // The origin the owner signs in on, e.g. https://web-production-c6c3c1bf.up.railway.app. Passkeys are bound to
  // its host name, so a new domain means registering the passkey again.
  BETTER_AUTH_URL: z
    .string()
    .refine(isBareOrigin, 'must be an http(s) origin without a path'),
  // The AES-256-GCM key for the *_enc columns (openssl rand -hex 32). Losing it makes every stored ID unreadable.
  DATA_KEY_V1: z.string().regex(DATA_KEY_HEX, 'must be 64 hex characters'),

  // Integrations: optional until each one is switched on (container.ts uses a fake or "not configured" without them).
  // The long-lived Beds24 refresh token (from the invite code); access tokens are made from it and cached.
  BEDS24_REFRESH_TOKEN: z.string().min(MIN_TOKEN_LENGTH).optional(),
  SWITCHBOT_TOKEN: z.string().min(MIN_TOKEN_LENGTH).optional(),
  SWITCHBOT_SECRET: z.string().min(MIN_SWITCHBOT_SECRET_LENGTH).optional(),
  TELEGRAM_BOT_TOKEN: z.string().regex(TELEGRAM_BOT_TOKEN_FORMAT).optional(),
  TELEGRAM_CHAT_ID: z.string().regex(TELEGRAM_CHAT_ID_FORMAT).optional(),
  RESEND_API_KEY: z.string().regex(RESEND_API_KEY_FORMAT).optional(),
  // Alert emails: the sender on a domain verified in Resend, and the owner's inbox.
  ALERT_EMAIL_FROM: z.email().optional(),
  ALERT_EMAIL_TO: z.email().optional(),
  // The external monitor's ping URL (https only), called after each successful 5-minute job.
  HEALTHCHECK_PING_URL: z.string().refine(isHttpsUrl).optional(),
  // Prefix of every door-code name this environment owns (production 'aptm-p-', local 'aptm-d-'); only codes with
  // this prefix are ever changed or deleted on the keypads.
  ACCESS_CODE_PREFIX: z.string().regex(ACCESS_CODE_PREFIX_FORMAT).optional(),
  // The property-branded origin guest links use (decision 79), e.g. https://stay.example.com.
  GUEST_ORIGIN: z.string().refine(isBareOrigin).optional(),
  // 'off' lets the owner's password alone open the admin, for testing only (staging). Unset or 'on' asks for the
  // authenticator app or a recovery code after the password. Only these two values, so a typo cannot switch it off.
  OWNER_SECOND_FACTOR: z.enum(['on', 'off']).optional(),
  // Read only to refuse it (see checkedEnvSchema): Better Auth reads it on its own and then ignores the secret the app
  // passes, BETTER_AUTH_SECRET (and the derived one while OWNER_SECOND_FACTOR=off).
  BETTER_AUTH_SECRETS: z.string().optional(),
})

/** Variables that only work together: either all set or none. */
const ENV_PAIRS: ReadonlyArray<readonly [EnvKey, EnvKey]> = [
  ['SWITCHBOT_TOKEN', 'SWITCHBOT_SECRET'],
  ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'],
  ['RESEND_API_KEY', 'ALERT_EMAIL_FROM'],
  ['RESEND_API_KEY', 'ALERT_EMAIL_TO'],
]

/**
 * A variable that may only be set when another one is: the SwitchBot credentials can change and delete door codes,
 * so they need this environment's code prefix (without it a local run could touch production codes).
 */
const ENV_REQUIRES: ReadonlyArray<readonly [EnvKey, EnvKey]> = [
  ['SWITCHBOT_TOKEN', 'ACCESS_CODE_PREFIX'],
]

const checkedEnvSchema = envSchema.superRefine((env, context) => {
  if (env.BETTER_AUTH_SECRETS !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['BETTER_AUTH_SECRETS'],
      message: 'must not be set: the app signs with BETTER_AUTH_SECRET',
    })
  }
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
    const problems = result.error.issues.map(
      (issue) =>
        `${issue.path.join('.')}: ${issue.code === 'invalid_type' ? 'missing' : 'invalid'}`,
    )
    throw new Error(`Invalid environment: ${problems.join('; ')}`)
  }
  return Object.freeze(result.data)
}

let cached: Env | null = null

/** The process environment, parsed on first use (not at import, so builds need no secrets). */
export function getEnv(): Env {
  cached ??= parseEnv(process.env)
  return cached
}
