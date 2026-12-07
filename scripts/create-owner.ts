// Creates the one owner account with the authenticator app already on (P0.4 check 5). Once per database; a second
// run is refused.
//
//   OWNER_EMAIL=you@example.com pnpm owner:create
//
// Reads DATABASE_URL, BETTER_AUTH_SECRET and BETTER_AUTH_URL from the environment or .env.local. For Railway, use the
// Postgres service's public URL with ?sslmode=no-verify (encrypted; Railway's certificate is self-signed) and the
// web service's two auth variables. Everything needed to sign in (password, authenticator setup key, recovery
// codes) goes to .secrets/owner-login-<host>.txt, readable by you only, and never to the screen. Move it to the
// password manager and delete the file.
import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { config } from 'dotenv'
import { count, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { z } from 'zod'
import { createAuth } from '#/platform/auth/auth'
import { createOwner } from '#/platform/auth/create-owner'
import * as authSchema from '#/platform/db/auth-schema'
import { parseEnv } from '#/platform/env'

const PASSWORD_BYTES = 24
// OWNER_LOGIN_DIR only for tests; the file belongs in the gitignored .secrets/.
const SECRETS_DIR = process.env.OWNER_LOGIN_DIR ?? '.secrets'

async function ownerExists(db: ReturnType<typeof drizzle>): Promise<boolean> {
  const [row] = await db.select({ users: count() }).from(authSchema.user)
  return row.users > 0
}

async function main(): Promise<void> {
  config({ path: ['.env.local', '.env'], quiet: true })
  const email = z.email().parse(process.env.OWNER_EMAIL, {
    error: () => 'Set OWNER_EMAIL to the owner’s email address',
  })
  const env = parseEnv(process.env)
  const password = randomBytes(PASSWORD_BYTES).toString('base64url')
  const file = `${SECRETS_DIR}/owner-login-${new URL(env.BETTER_AUTH_URL).hostname}.txt`

  const db = drizzle(env.DATABASE_URL, { schema: authSchema })
  try {
    if (await ownerExists(db)) throw new Error('Sign-up is closed.')
    await createOwnerWithFile(db, env, { email, password, file })
  } finally {
    await db.$client.end()
  }
  process.stdout.write(
    `Owner account created for ${email}, with the authenticator app on.\n` +
      `Password, setup key and recovery codes are in ${file}.\n` +
      'Next: add the setup key to your authenticator app, then sign in at /admin/login and add a passkey.\n',
  )
}

interface OwnerFile {
  readonly email: string
  readonly password: string
  readonly file: string
}

async function createOwnerWithFile(
  db: ReturnType<typeof drizzle>,
  env: ReturnType<typeof parseEnv>,
  { email, password, file }: OwnerFile,
): Promise<void> {
  // The password goes to disk before the account exists ('wx' refuses to overwrite an earlier file).
  await mkdir(SECRETS_DIR, { recursive: true, mode: 0o700 })
  await writeFile(
    file,
    `Admin sign-in for ${env.BETTER_AUTH_URL}/admin/login\nEmail: ${email}\nPassword: ${password}\n`,
    { mode: 0o600, flag: 'wx' },
  )
  try {
    const auth = createAuth(db, {
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL,
      ownerBootstrap: true,
    })
    const secondFactor = await createOwner(auth, db, { email, password })
    // Without these lines the owner could not sign in, so a failed write removes the account too.
    await appendFile(
      file,
      [
        '',
        `Authenticator app setup key: ${secondFactor.setupKey}`,
        `Authenticator link: ${secondFactor.totpURI}`,
        '',
        'Recovery codes (each works once):',
        ...secondFactor.recoveryCodes,
        '',
        'Move all of this to your password manager, then delete this file.',
        '',
      ].join('\n'),
    ).catch(async (error: unknown) => {
      await db.delete(authSchema.user).where(eq(authSchema.user.email, email))
      throw error
    })
  } catch (error: unknown) {
    // There was no owner before this run, so an account now is this run's: createOwner could not remove it.
    const isAccountLeft = await ownerExists(db).catch(() => true)
    if (isAccountLeft) {
      process.stderr.write(`An owner account exists; ${file} was kept.\n`)
    } else {
      await rm(file, { force: true })
    }
    throw error
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`Owner not created: ${message}\n`)
  process.exitCode = 1
})
