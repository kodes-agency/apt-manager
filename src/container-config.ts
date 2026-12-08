// Which integrations this process has (pure: env in, plain config out). container.ts builds an adapter for each
// non-null entry; a null entry means "not configured", and the job step that needs it is skipped and logged.
import type { Env } from '#/platform/env'

/** The production environment's door-code prefix (architecture 7.3, "Code name"). */
export const PRODUCTION_CODE_PREFIX = 'aptm-p-'

export interface SwitchBotSetup {
  readonly token: string
  readonly secret: string
  /** `ACCESS_CODE_PREFIX`: only codes with this prefix are ever changed. */
  readonly prefix: string
  /**
   * The daily delete of expired and orphan codes runs in production only (decision 75). The app has no other clean
   * production signal (NODE_ENV is also 'production' in the e2e build), so it is derived from the prefix.
   */
  readonly cleanupEnabled: boolean
}

export interface ContainerConfig {
  /** `BETTER_AUTH_URL`: the admin origin, used for the link in every alert. */
  readonly adminOrigin: string
  /** `GUEST_ORIGIN`; null when unset (guest links cannot be issued: logged per apply, never the admin origin). */
  readonly guestOrigin: string | null
  readonly webhookSecret: string
  readonly beds24: { readonly refreshToken: string } | null
  readonly switchbot: SwitchBotSetup | null
  readonly telegram: {
    readonly botToken: string
    readonly chatId: string
  } | null
  readonly email: {
    readonly apiKey: string
    readonly from: string
    readonly to: string
  } | null
  readonly healthcheckUrl: string | null
}

function switchbotOf(env: Env): SwitchBotSetup | null {
  const { SWITCHBOT_TOKEN, SWITCHBOT_SECRET, ACCESS_CODE_PREFIX } = env
  if (!SWITCHBOT_TOKEN || !SWITCHBOT_SECRET || !ACCESS_CODE_PREFIX) return null
  return {
    token: SWITCHBOT_TOKEN,
    secret: SWITCHBOT_SECRET,
    prefix: ACCESS_CODE_PREFIX,
    cleanupEnabled: ACCESS_CODE_PREFIX === PRODUCTION_CODE_PREFIX,
  }
}

function emailOf(env: Env): ContainerConfig['email'] {
  const { RESEND_API_KEY, ALERT_EMAIL_FROM, ALERT_EMAIL_TO } = env
  if (!RESEND_API_KEY || !ALERT_EMAIL_FROM || !ALERT_EMAIL_TO) return null
  return { apiKey: RESEND_API_KEY, from: ALERT_EMAIL_FROM, to: ALERT_EMAIL_TO }
}

function telegramOf(env: Env): ContainerConfig['telegram'] {
  const { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = env
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return null
  return { botToken: TELEGRAM_BOT_TOKEN, chatId: TELEGRAM_CHAT_ID }
}

export function containerConfig(env: Env): ContainerConfig {
  return {
    adminOrigin: env.BETTER_AUTH_URL,
    guestOrigin: env.GUEST_ORIGIN ?? null,
    webhookSecret: env.BEDS24_WEBHOOK_SECRET,
    beds24: env.BEDS24_REFRESH_TOKEN
      ? { refreshToken: env.BEDS24_REFRESH_TOKEN }
      : null,
    switchbot: switchbotOf(env),
    telegram: telegramOf(env),
    email: emailOf(env),
    healthcheckUrl: env.HEALTHCHECK_PING_URL ?? null,
  }
}

/** For the start-up log line: which integrations are on (names and booleans only, never a value). */
export function integrationSwitches(
  config: ContainerConfig,
): Readonly<Record<string, boolean>> {
  return {
    beds24: config.beds24 !== null,
    switchbot: config.switchbot !== null,
    telegram: config.telegram !== null,
    email: config.email !== null,
    healthcheck: config.healthcheckUrl !== null,
    guestOrigin: config.guestOrigin !== null,
  }
}
