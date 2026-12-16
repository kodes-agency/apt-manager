// The composition root (server only: imported by the Nitro schedule plugin and the webhook route's server handler).
// Builds the adapters from env once per process, on first use, and hands them out typed as their ports. An
// integration without its env vars is left out (null), never replaced by a fake: the step that needs it is skipped
// and logs `integration_not_configured` (in production it fails and logs `required_integration_missing`, as does a
// missing monitor or alert channel). Which ones
// are on, and whether Beds24 may be written to, is decided by container-config.ts (pure, unit-tested).
import type { HashKey } from '#/modules/registration'
import type { BookingSource } from '#/modules/stays'
import {
  SHORT_CALL_BUDGET,
  createBeds24BookingSource,
  createBeds24GuestMessenger,
  createBeds24WebhookRecorder,
  createPostgresTokenStore,
  parseBookingSignal,
} from '#/integrations/beds24'
import type {
  Beds24CallBudget,
  Beds24Credits,
  TokenStore,
} from '#/integrations/beds24'
import { createSesNotifier, putJobHeartbeat } from '#/integrations/aws'
import { createGuidePhotos } from '#/integrations/bucket'
import { createOwnerPush } from '#/integrations/web-push'
import { createEstiCsvChannel } from '#/integrations/esti-csv'
import { pingHealthcheck } from '#/integrations/healthcheck'
import { createResendNotifier } from '#/integrations/resend'
import {
  SWITCHBOT_DAILY_CALL_LIMIT,
  createSwitchBotProvider,
} from '#/integrations/switchbot'
import { createTelegramNotifier } from '#/integrations/telegram'
import { writeStateValue } from '#/platform/state/integration-state'
import type { StateKey } from '#/platform/state/keys'
import type { AccessServices, AppServices } from '#/flows/services'
import { rowHashKeyFromEnv } from '#/platform/crypto/derive-key'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { getDb } from '#/platform/db/client'
import { beds24WebhookEvents } from '#/platform/db/schema'
import { getEnv } from '#/platform/env'
import { logErrorFields, logInfo } from '#/platform/log'
import {
  containerConfig,
  integrationSwitches,
  missingRequiredIntegrations,
} from './container-config'
import type { ContainerConfig, SwitchBotSetup } from './container-config'

/** `{ remaining?, resetsInSeconds?, requestCost?, at }`: Beds24's credit headers of the last call (plain numbers). */
export const BEDS24_CREDITS_KEY = 'beds24.credits' satisfies StateKey

function creditsRecorder(db: AppDb) {
  return (credits: Beds24Credits): Promise<void> => {
    const known = Object.entries(credits).filter(
      (entry): entry is [string, number] => entry[1] !== null,
    )
    return writeStateValue(db, BEDS24_CREDITS_KEY, {
      ...Object.fromEntries(known),
      at: new Date().toISOString(),
    })
  }
}

/**
 * One BookingSource per property id (the id is a setting, read per run); all share the Postgres token store. `http`:
 * the call budget (SHORT_CALL_BUDGET for the link writer, which calls Beds24 under a stay's lock).
 */
function bookingSources(
  refreshToken: string,
  webhookSecret: string,
  tokenStore: TokenStore,
  onCredits: (credits: Beds24Credits) => Promise<void>,
  writesEnabled: boolean,
  http?: Beds24CallBudget,
): (propertyId: number) => BookingSource {
  const built = new Map<number, BookingSource>()
  return (propertyId) => {
    const known = built.get(propertyId)
    if (known !== undefined) return known
    const source = createBeds24BookingSource({
      refreshToken,
      webhookSecret,
      tokenStore,
      propertyId,
      onCredits,
      http,
      writesEnabled,
    })
    built.set(propertyId, source)
    return source
  }
}

/** A new SwitchBot adapter per job run: its in-memory call count is that run's alone. */
function accessOf(setup: SwitchBotSetup | null): AccessServices | null {
  if (setup === null) return null
  return {
    openRun: () => {
      const provider = createSwitchBotProvider({
        token: setup.token,
        secret: setup.secret,
        ownCodePrefix: setup.prefix,
      })
      return { provider, callCount: provider.callCount }
    },
    prefix: setup.prefix,
    dailyCallLimit: SWITCHBOT_DAILY_CALL_LIMIT,
    cleanupEnabled: setup.cleanupEnabled,
  }
}

function monitorOf(config: ContainerConfig): AppServices['pingHealthcheck'] {
  const monitor = config.healthcheck
  if (!monitor) return null
  return 'aws' in monitor
    ? () => putJobHeartbeat(monitor.aws)
    : () => pingHealthcheck(monitor)
}

function notifiersOf(config: ContainerConfig): AppServices['notifiers'] {
  return {
    ...(config.telegram === null
      ? {}
      : { telegram: createTelegramNotifier(config.telegram) }),
    ...(config.email === null
      ? {}
      : {
          email:
            config.email.provider === 'ses'
              ? createSesNotifier(config.email)
              : createResendNotifier(config.email),
        }),
  }
}

export function buildServices(
  config: ContainerConfig,
  db: AppDb,
  cipher: AppServices['cipher'],
  rowHashKey: HashKey,
): AppServices {
  const tokenStore = createPostgresTokenStore(db, cipher)
  const onCredits = creditsRecorder(db)
  const { beds24, webhookSecret } = config
  return {
    db,
    cipher,
    now: () => new Date(),
    startedAt: new Date(),
    adminOrigin: config.adminOrigin,
    previousAdminOrigin: config.previousAdminOrigin,
    guestOrigin: config.guestOrigin,
    webhookParser: {
      parseWebhook: (request) => parseBookingSignal(request, webhookSecret),
    },
    // Phase 0 (P0.2): remove with the recorder, its table and the overview counter once P0.2 is confirmed.
    webhookRecorder: createBeds24WebhookRecorder({
      secret: webhookSecret,
      save: async (summary) => {
        await db
          .insert(beds24WebhookEvents)
          .values({ ...summary, fieldNames: [...summary.fieldNames] })
      },
    }),
    bookingSource:
      beds24 === null
        ? null
        : bookingSources(
            beds24.refreshToken,
            webhookSecret,
            tokenStore,
            onCredits,
            beds24.writesEnabled,
          ),
    linkWriter:
      beds24 === null
        ? null
        : bookingSources(
            beds24.refreshToken,
            webhookSecret,
            tokenStore,
            onCredits,
            beds24.writesEnabled,
            SHORT_CALL_BUDGET,
          ),
    guestMessenger:
      beds24 === null
        ? null
        : createBeds24GuestMessenger({
            refreshToken: beds24.refreshToken,
            tokenStore,
            onCredits,
            writesEnabled: beds24.writesEnabled,
          }),
    access: accessOf(config.switchbot),
    notifiers: notifiersOf(config),
    ...(config.guidePhotos
      ? { guidePhotos: createGuidePhotos(config.guidePhotos) }
      : {}),
    ...(config.ownerPushEnabled ? { ownerPush: createOwnerPush() } : {}),
    pingHealthcheck: monitorOf(config),
    estiChannel: createEstiCsvChannel(),
    rowHashKey,
    isProduction: config.isProduction,
    doorCodesEnabled: config.doorCodesEnabled,
    guestMessagesEnabled: config.guestMessagesEnabled,
    guestLinkChatEnabled: config.guestLinkChatEnabled,
    // Without a Beds24 token there is no adapter to write with, so this only matters when there is one.
    beds24WritesEnabled: beds24?.writesEnabled ?? config.isProduction,
  }
}

let services: AppServices | null = null

/** The process's services, built on first use (not at import, so builds need no env). */
export function getServices(): AppServices {
  if (services !== null) return services
  const env = getEnv()
  const config = containerConfig(env)
  services = buildServices(
    config,
    getDb(),
    createFieldCipher(keyRingFromEnv(env)),
    rowHashKeyFromEnv(env),
  )
  logInfo('integrations_configured', integrationSwitches(config))
  for (const integration of missingRequiredIntegrations(config)) {
    logErrorFields('required_integration_missing', {
      integration,
      environment: 'production',
    })
  }
  return services
}
