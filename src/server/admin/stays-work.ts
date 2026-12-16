// The reads behind the stays list (/admin) and the stay page (/admin/stays/$stayId). Plain functions over
// AppServices; stays.ts wraps them in admin server functions. Views are the flows' plain JSON; nothing secret.
import { count, max } from 'drizzle-orm'
import { readJobSettings } from '#/flows/flow-settings'
import { listStaysForAdmin } from '#/flows/list-upcoming-stays'
import type { StayList, StayListFilter } from '#/flows/list-upcoming-stays'
import {
  loadCodeMessage,
  loadStayDetail,
  viewGuestRegister,
} from '#/flows/load-stay-detail'
import type {
  CodeMessage,
  RegisterGuest,
  StayDetail,
} from '#/flows/load-stay-detail'
import { listStayProblemsForAdmin } from '#/flows/problem-admin'
import type { AdminProblemItem } from '#/flows/problem-admin'
import type { AppServices } from '#/flows/services'
import { beds24WebhookEvents } from '#/platform/db/schema'

export interface WebhookSummary {
  readonly events: number
  readonly lastAt: string | null
}

/** Phase 0 (P0.2) only: how many Beds24 webhooks arrived, and the last one. Goes when P0.2 drops the table. */
export async function loadWebhookSummary(
  services: AppServices,
): Promise<WebhookSummary> {
  const [row] = await services.db
    .select({ events: count(), lastAt: max(beds24WebhookEvents.receivedAt) })
    .from(beds24WebhookEvents)
  return {
    events: row.events,
    lastAt: row.lastAt ? row.lastAt.toISOString() : null,
  }
}

export function loadStaysList(
  services: AppServices,
  filter: StayListFilter,
  page = 1,
): Promise<StayList> {
  return listStaysForAdmin(filter, services, page)
}

export interface StayPageDefaults {
  /** `stay.check_in_time`, `stay.check_out_time` ('HH:MM' Sofia): the override form starts from them. */
  readonly checkInTime: string | null
  readonly checkOutTime: string | null
}

export type StayPage =
  | {
      readonly kind: 'ok'
      readonly detail: StayDetail
      readonly defaults: StayPageDefaults
      /** SwitchBot is set up: without it the page hides the code actions and says why. */
      readonly accessConfigured: boolean
      /** The stay's problem reports, open first; never their text. */
      readonly problems: readonly AdminProblemItem[]
    }
  | { readonly kind: 'not_found' }

export async function loadStayPage(
  services: AppServices,
  stayId: string,
): Promise<StayPage> {
  const settings = await readJobSettings(services.db)
  const detail = await loadStayDetail(stayId, {
    db: services.db,
    cipher: services.cipher,
    now: services.now,
    stayTimes: settings.stayTimes,
    rowHashKey: services.rowHashKey,
    accessConfigured: services.access !== null,
  })
  if (detail === null) return { kind: 'not_found' }
  return {
    kind: 'ok',
    detail,
    defaults: {
      checkInTime: settings.stayTimes.checkInTime,
      checkOutTime: settings.stayTimes.checkOutTime,
    },
    accessConfigured: services.access !== null,
    problems: await listStayProblemsForAdmin(services.db, stayId),
  }
}

export type RegisterResult =
  | { readonly kind: 'ok'; readonly guests: readonly RegisterGuest[] }
  | { readonly kind: 'not_found' }

/** The register with every ID field: audited (`guest_data_viewed`) by the flow on every call. */
export async function loadGuestRegister(
  services: AppServices,
  stayId: string,
): Promise<RegisterResult> {
  const guests = await viewGuestRegister(stayId, services)
  return guests === null ? { kind: 'not_found' } : { kind: 'ok', guests }
}

export type CodeMessageResult =
  | { readonly kind: 'ok'; readonly message: CodeMessage }
  | { readonly kind: 'no_code' }

export async function loadCodeMessageFor(
  services: AppServices,
  stayId: string,
): Promise<CodeMessageResult> {
  const message = await loadCodeMessage(stayId, services)
  return message === null ? { kind: 'no_code' } : { kind: 'ok', message }
}

// The view types the pages render, re-exported so routes import nothing from src/flows.
export type { StayList, StayListItem } from '#/flows/list-upcoming-stays'
export type {
  CodeMessage,
  GrantView,
  GuestView,
  RegisterGuest,
  StayAlertView,
  StayDetail,
} from '#/flows/load-stay-detail'
export type {
  AttentionReason,
  CheckInStatusValue,
  DoorCodeStatus,
  EstiStatus,
  LinkStatus,
  StayAdminStatus,
} from '#/flows/stay-admin-status'
