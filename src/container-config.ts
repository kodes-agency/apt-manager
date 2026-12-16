// Which integrations this process has (pure: env in, plain config out). container.ts builds an adapter for each
// non-null entry; a null entry means "not configured", and the job step that needs it is skipped and logged.
import {
  PRODUCTION_CODE_PREFIX,
  PRODUCTION_ENVIRONMENT_NAME,
  supportsPushOrigin,
} from '#/platform/env'
import type { AlertCredentials } from '#/integrations/aws'
import { isRailwayBucket } from '#/integrations/bucket'
import type { GuideBucketConfig } from '#/integrations/bucket'
import type { Env } from '#/platform/env'

export { PRODUCTION_CODE_PREFIX }

const LOCAL_ENVIRONMENT_NAME = 'local'

export interface SwitchBotSetup {
  readonly token: string
  readonly secret: string
  /** `ACCESS_CODE_PREFIX`: only codes with this prefix are ever changed. */
  readonly prefix: string
  /**
   * The daily delete of expired and orphan codes runs in production only (decision 75): the Railway production
   * environment (`isProduction`) with the production code prefix. A local or one-off run that holds the production
   * SwitchBot keys and prefix has no grants of its own, so every real code would look like an orphan to it.
   */
  readonly cleanupEnabled: boolean
}

export interface Beds24Setup {
  readonly refreshToken: string
  /**
   * Guest links and door-code messages are written to Beds24 in production only. A staging or local run that has the
   * production token must never reach a real guest; reads (the pull, the webhook) are unaffected.
   */
  readonly writesEnabled: boolean
}

export interface ContainerConfig {
  /** `BETTER_AUTH_URL`: the admin origin, used for the link in every alert. */
  readonly adminOrigin: string
  readonly previousAdminOrigin?: string
  /** `GUEST_ORIGIN`; null when unset (guest links cannot be issued: logged per apply, never the admin origin). */
  readonly guestOrigin: string | null
  readonly webhookSecret: string
  readonly beds24: Beds24Setup | null
  readonly switchbot: SwitchBotSetup | null
  readonly telegram: {
    readonly botToken: string
    readonly chatId: string
  } | null
  readonly email:
    | ({
        readonly from: string
        readonly to: string
      } & (
        | { readonly provider: 'resend'; readonly apiKey: string }
        | ({ readonly provider: 'ses' } & AlertCredentials)
      ))
    | null
  readonly healthcheck:
    { readonly url: string } | { readonly aws: AlertCredentials } | null
  /**
   * True only when Railway says this is the production environment (`RAILWAY_ENVIRONMENT_NAME`, injected by the
   * platform, so a copied or reset variable cannot change it). NODE_ENV cannot tell: the e2e build is 'production' too.
   */
  readonly isProduction: boolean
  /** `RAILWAY_ENVIRONMENT_NAME`, or 'local' when it is not set; for the start-up log line. */
  readonly environmentName: string
  /** False when `DOOR_CODES=off`: door codes are paused on purpose (no SwitchBot call from the jobs). */
  readonly doorCodesEnabled: boolean
  /** False when `GUEST_MESSAGES=off`: the app holds messages to guests. */
  readonly guestMessagesEnabled: boolean
  /** Explicit opt-in. The booking chat must have only one sender for initial links. */
  readonly guestLinkChatEnabled: boolean
  /** Password-only testing must never grant a device lasting access. */
  readonly guidePhotos?: GuideBucketConfig
  readonly ownerPushEnabled: boolean
}

function switchbotOf(env: Env, isProduction: boolean): SwitchBotSetup | null {
  const { SWITCHBOT_TOKEN, SWITCHBOT_SECRET, ACCESS_CODE_PREFIX } = env
  if (!SWITCHBOT_TOKEN || !SWITCHBOT_SECRET || !ACCESS_CODE_PREFIX) return null
  return {
    token: SWITCHBOT_TOKEN,
    secret: SWITCHBOT_SECRET,
    prefix: ACCESS_CODE_PREFIX,
    cleanupEnabled:
      isProduction && ACCESS_CODE_PREFIX === PRODUCTION_CODE_PREFIX,
  }
}

function credentialsOf(env: Env): AlertCredentials | null {
  const {
    ALERT_AWS_ACCESS_KEY_ID: accessKeyId,
    ALERT_AWS_SECRET_ACCESS_KEY: secretAccessKey,
    ALERT_AWS_REGION: region,
  } = env
  return accessKeyId && secretAccessKey && region
    ? { accessKeyId, secretAccessKey, region }
    : null
}

function emailOf(
  env: Env,
  aws: AlertCredentials | null,
): ContainerConfig['email'] {
  const { RESEND_API_KEY, ALERT_EMAIL_FROM: from, ALERT_EMAIL_TO: to } = env
  if (!from || !to) return null
  if (aws) return { provider: 'ses', ...aws, from, to }
  return RESEND_API_KEY
    ? { provider: 'resend', apiKey: RESEND_API_KEY, from, to }
    : null
}

function monitorOf(
  env: Env,
  aws: AlertCredentials | null,
): ContainerConfig['healthcheck'] {
  if (env.HEALTHCHECK_PING_URL) return { url: env.HEALTHCHECK_PING_URL }
  if (
    aws &&
    env.HEALTHCHECK_CLOUDWATCH === 'on' &&
    env.RAILWAY_ENVIRONMENT_NAME === PRODUCTION_ENVIRONMENT_NAME
  )
    return { aws }
  return null
}

function telegramOf(env: Env): ContainerConfig['telegram'] {
  const { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = env
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return null
  return { botToken: TELEGRAM_BOT_TOKEN, chatId: TELEGRAM_CHAT_ID }
}

export function containerConfig(env: Env): ContainerConfig {
  const aws = credentialsOf(env)
  const {
    GUIDE_PHOTO_BUCKET: bucket,
    GUIDE_PHOTO_REGION: region,
    GUIDE_PHOTO_ENDPOINT: endpoint,
    GUIDE_PHOTO_ACCESS_KEY_ID: accessKeyId,
    GUIDE_PHOTO_SECRET_ACCESS_KEY: secretAccessKey,
  } = env
  const isProduction =
    env.RAILWAY_ENVIRONMENT_NAME === PRODUCTION_ENVIRONMENT_NAME
  return {
    adminOrigin: env.BETTER_AUTH_URL,
    previousAdminOrigin: env.PREVIOUS_ADMIN_ORIGIN,
    guestOrigin: env.GUEST_ORIGIN ?? null,
    webhookSecret: env.BEDS24_WEBHOOK_SECRET,
    beds24: env.BEDS24_REFRESH_TOKEN
      ? {
          refreshToken: env.BEDS24_REFRESH_TOKEN,
          writesEnabled: isProduction,
        }
      : null,
    switchbot: switchbotOf(env, isProduction),
    telegram: telegramOf(env),
    email: emailOf(env, aws),
    healthcheck: monitorOf(env, aws),
    isProduction,
    environmentName: env.RAILWAY_ENVIRONMENT_NAME ?? LOCAL_ENVIRONMENT_NAME,
    doorCodesEnabled: env.DOOR_CODES !== 'off',
    guestMessagesEnabled: env.GUEST_MESSAGES !== 'off',
    guestLinkChatEnabled: isProduction && env.GUEST_LINK_CHAT === 'on',
    ...(bucket &&
    region &&
    endpoint &&
    accessKeyId &&
    secretAccessKey &&
    isRailwayBucket(bucket, endpoint, region)
      ? {
          guidePhotos: {
            bucket,
            region,
            endpoint,
            accessKeyId,
            secretAccessKey,
          },
        }
      : {}),
    ownerPushEnabled:
      env.OWNER_SECOND_FACTOR !== 'off' &&
      supportsPushOrigin(env.BETTER_AUTH_URL),
  }
}

/**
 * What a production start cannot do without and does not have (names only): Beds24, SwitchBot, the external monitor
 * (nobody would hear that the server stopped) and at least one alert channel (alerts would reach nobody).
 */
export function missingRequiredIntegrations(
  config: ContainerConfig,
): readonly string[] {
  if (!config.isProduction) return []
  return [
    ...(config.beds24 === null ? ['beds24'] : []),
    ...(config.switchbot === null ? ['switchbot'] : []),
    ...(config.healthcheck === null ? ['healthcheck'] : []),
    ...(config.telegram === null && config.email === null
      ? ['alert_channel']
      : []),
  ]
}

/**
 * For the start-up log line: the environment name and which integrations are on (names and booleans only, never a
 * value). `beds24Writes` says whether guest links and door-code messages may be written to Beds24 here.
 */
export function integrationSwitches(
  config: ContainerConfig,
): Readonly<Record<string, boolean | string>> {
  return {
    environment: config.environmentName,
    guidePhotos: config.guidePhotos !== undefined,
    beds24Writes: config.beds24?.writesEnabled ?? false,
    beds24: config.beds24 !== null,
    switchbot: config.switchbot !== null,
    telegram: config.telegram !== null,
    email: config.email !== null,
    healthcheck: config.healthcheck !== null,
    guestOrigin: config.guestOrigin !== null,
    doorCodes: config.doorCodesEnabled,
    guestMessages: config.guestMessagesEnabled,
    guestLinkChat: config.guestLinkChatEnabled,
  }
}
