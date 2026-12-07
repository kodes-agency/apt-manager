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

const LOCAL_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
])
// Railway's private network runs over encrypted WireGuard tunnels.
const PRIVATE_HOST_SUFFIX = '.railway.internal'
// sslmode values with which node-postgres always encrypts ('no-verify' for self-signed certificates).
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
})

export type Env = Readonly<z.infer<typeof envSchema>>

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source)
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
