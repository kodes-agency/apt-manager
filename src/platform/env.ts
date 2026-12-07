// Typed environment, checked once at first use. Errors name the variables, never their values.
import { z } from 'zod'

const MIN_SECRET_LENGTH = 32

const envSchema = z.object({
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL'),
  BEDS24_WEBHOOK_SECRET: z
    .string()
    .min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`),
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
