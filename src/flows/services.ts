// What the scheduled jobs and the webhook route run with: the database, the cipher, the clock and the adapters, typed
// as their ports. src/container.ts builds one from env for production; tests build one from fakes and a fixed clock.
// A null adapter means "not configured": the step that needs it is skipped and logged (no fakes in production).
import type { AccessProvider, GuestMessenger } from '#/modules/access'
import type { Notifier } from '#/modules/alerts'
import type { GuidePhotos } from '#/modules/media'
import type { OwnerPush } from '#/modules/owner-push'
import type { HashKey, RegistrationChannel } from '#/modules/registration'
import type { BookingSource, WebhookError } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import type { Result } from '#/shared/result'
import type { BookingWriter } from './link-support'
import type { SwitchBotCalls } from './reconcile-access'

/** One job run's SwitchBot adapter and its own call count (each run adds its calls to the day's stored total). */
export interface AccessRun {
  readonly provider: AccessProvider
  readonly callCount: () => SwitchBotCalls
}

export interface AccessServices {
  /**
   * A new adapter per job run, so a run's call count holds its own calls only, even when the daily job and the
   * 5-minute job run at once.
   */
  readonly openRun: () => AccessRun
  /** `ACCESS_CODE_PREFIX`. */
  readonly prefix: string
  /** SwitchBot's daily call limit (`switchbot_calls_high` at half of it). */
  readonly dailyCallLimit: number
  /** Daily delete of expired and orphan codes: production only (decision 75). */
  readonly cleanupEnabled: boolean
}

/**
 * Phase 0 (P0.2): records a summary of each authenticated webhook (`beds24_webhook_event`) until P0.2 has confirmed
 * the body shape. Copies the request only once its secret is accepted; `record` never throws.
 */
export interface WebhookRecorder {
  readonly copyIfAuthorized: (request: Request) => Request | null
  readonly record: (copy: Request) => Promise<void>
}

/** The external monitor ping; a failure is a log line only. */
export type HealthcheckPing = () => Promise<
  Result<void, { readonly kind: string }>
>

export interface AppServices {
  readonly ownerPush?: OwnerPush
  readonly guidePhotos?: GuidePhotos
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  /** `BETTER_AUTH_URL`. */
  readonly adminOrigin: string
  /** A former host whose stored alert links can be moved to the current admin site. */
  readonly previousAdminOrigin?: string
  /** `GUEST_ORIGIN`, or null when unset. */
  readonly guestOrigin: string | null
  /** Checks the webhook secret and parses the body; needs only `BEDS24_WEBHOOK_SECRET`, so it is always there. */
  readonly webhookParser: {
    parseWebhook: (
      request: Request,
    ) => Promise<Result<{ bookingId: number }, WebhookError>>
  }
  /** The phase-0 webhook recorder; left out, nothing is recorded. Removed with its table after P0.2. */
  readonly webhookRecorder?: WebhookRecorder | null
  /** The Beds24 API for one property (`beds24.property_id`, read per run); null without `BEDS24_REFRESH_TOKEN`. */
  readonly bookingSource: ((propertyId: number) => BookingSource) | null
  /**
   * The same Beds24 API with a short call budget (one try, 5 s), for the calls made while a stay's link lock is held:
   * the GUESTLINK write-back, Resend and Replace. Left out: `bookingSource` is used.
   */
  readonly linkWriter?: ((propertyId: number) => BookingWriter) | null
  /** The Beds24 message API (door code in the platform chat); null without `BEDS24_REFRESH_TOKEN`. */
  readonly guestMessenger: GuestMessenger | null
  readonly access: AccessServices | null
  readonly notifiers: {
    readonly telegram?: Notifier
    readonly email?: Notifier
  }
  readonly pingHealthcheck: HealthcheckPing | null
  /** Writes the ЕСТИ upload file (the CSV channel); built in the container like every other adapter. */
  readonly estiChannel: RegistrationChannel
  /**
   * The key of the ЕСТИ row hash (what was last sent for each row), derived from the data key in the container so
   * no server function reads the secret itself.
   */
  readonly rowHashKey: HashKey
  /**
   * True in the production environment only (`RAILWAY_ENVIRONMENT_NAME`, see container-config.ts). There a missing
   * Beds24, SwitchBot, monitor or alert channel is a failed step, not a skipped one (job-steps.ts). Required, with no
   * default, so a new construction site cannot quietly turn production's loud failures back into clean skips.
   */
  readonly isProduction: boolean
  /**
   * False while door codes are paused on purpose (`DOOR_CODES=off`): the jobs make no SwitchBot call and their steps
   * report "paused". Required, like `beds24WritesEnabled`.
   */
  readonly doorCodesEnabled: boolean
  /** False while outgoing guest messages from the app are paused (`GUEST_MESSAGES=off`). Required. */
  readonly guestMessagesEnabled: boolean
  /** Direct delivery of initial guest links through Beds24 messaging. Opt in only without a provider template. */
  readonly guestLinkChatEnabled?: boolean
  /**
   * Whether Beds24 may be written to (guest links and door-code messages): production only. When false the steps
   * that write are skipped and the adapters make no call either. Required, with no default, so a new construction
   * site cannot write to real guests by forgetting it (tests with fakes say `true` out loud).
   */
  readonly beds24WritesEnabled: boolean
  /** How long the owner's stay actions and the Beds24 jobs wait for a stay's link lock; left out: 5 s (LOCK_WAIT_MS). */
  readonly lockWaitMs?: number
  /** When this process started; a watched job that never recorded a success is judged from here. */
  readonly startedAt?: Date
}
