// What the guest home page shows (product spec 3.1 and 4): where the stay is (before arrival, arrival day, during,
// after), the one next step for that stage (on the departure day, check-out: decision 167), the stay's dates, the
// apartment, and the directions and entrance instructions from the first visit (decision 97). Shows no code and marks nothing as shown; the access page does
// that. Nothing personal: no names, no ID data.
import type { AccessStay } from '#/modules/access'
import { codeWindow, guestAccessView, hasPlatformChat } from '#/modules/access'
import {
  loadAccessPointContent,
  loadGuestAccessData,
} from '#/modules/access/index.server'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import { isWaitingForApartment } from '#/modules/stays'
import { getStayWifi, listApartments } from '#/modules/stays/index.server'
import type { ApartmentWifi } from '#/modules/stays/index.server'
import type { StayTimeSettings } from '#/modules/stays'
import type { AppDb } from '#/platform/db/client'
import { compareDays, endOfSofiaDay, sofiaDateOf } from '#/shared/sofia-time'
import { loadAccessStay } from './access-support'

export const HOME_STAGES = [
  'before_arrival',
  'arrival_day',
  'during_stay',
  'after_stay',
] as const
export type HomeStage = (typeof HOME_STAGES)[number]

export type HomeNextStep =
  'check_in' | 'see_code' | 'enjoy' | 'check_out' | 'confirming' | 'thanks'

export interface LoadGuestHomeDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly stayTimes: StayTimeSettings
}

export interface HomeDirection {
  readonly name: string
  /** The name in both languages; the page shows it with accessPointTitle, falling back to `name`. */
  readonly label: { readonly en: string; readonly bg: string } | null
  readonly instructions: { readonly en: string; readonly bg: string }
}

export interface GuestHome {
  readonly stage: HomeStage
  readonly nextStep: HomeNextStep
  readonly arrivalOn: string
  readonly departureOn: string
  /** The effective check-in and check-out instants (ISO), or null while the times are not set. */
  readonly checkInAt: string | null
  readonly checkOutAt: string | null
  /** The apartment's name; null while the stay waits for one. */
  readonly apartmentName: string | null
  /** Included only on a checked-in guest's own home while the stay is current. */
  readonly wifi?: ApartmentWifi & {
    readonly until: number
    readonly serverNow: number
  }
  readonly waitingForApartment: boolean
  readonly checkInDone: boolean
  /**
   * The booking came through a platform whose chat the host answers in (the door-code chat's rule, decision 94), so
   * the page says "ask in the booking chat"; otherwise it says "write to us" (decision 167).
   */
  readonly hasBookingChat: boolean
  /** Directions and entrance instructions; empty after the stay. */
  readonly directions: readonly HomeDirection[]
}

/** What the home page shows for a stay: the page itself, or only the neutral notice (cancelled, held, no-show). */
export type GuestHomeResult =
  | { readonly kind: 'home'; readonly home: GuestHome }
  | { readonly kind: 'notice' }

interface StageInput {
  readonly arrivalOn: string
  readonly departureOn: string
  readonly checkInAt: Date | null
  readonly checkOutAt: Date | null
}

/**
 * The stage at `now`. With times it goes by the check-in and check-out instants (the arrival day lasts until check-in
 * time); without them, by Sofia calendar days (the stay is "during" from the day after arrival to the departure day).
 */
export function homeStage(stay: StageInput, now: Date): HomeStage {
  const today = sofiaDateOf(now)
  const t = now.getTime()
  const isAfter = stay.checkOutAt
    ? t >= stay.checkOutAt.getTime()
    : compareDays(today, stay.departureOn) > 0
  if (isAfter) return 'after_stay'
  const isDuring = stay.checkInAt
    ? t >= stay.checkInAt.getTime()
    : compareDays(today, stay.arrivalOn) > 0
  if (isDuring) return 'during_stay'
  return compareDays(today, stay.arrivalOn) >= 0
    ? 'arrival_day'
    : 'before_arrival'
}

/**
 * True on the departure day (its Sofia calendar day) while the stay is under way: from midnight, or from check-in on
 * a same-day stay, until the effective check-out time (the owner's override, else the settings time). Without a
 * check-out time the whole day counts. After check-out the home's post-stay state takes over (decision 167).
 */
export function isDepartureDay(stay: StageInput, now: Date): boolean {
  return (
    sofiaDateOf(now) === stay.departureOn &&
    homeStage(stay, now) === 'during_stay'
  )
}

/** The one thing the home page asks the guest to do next. Getting in comes before the check-out card. */
export function homeNextStep(input: {
  readonly stage: HomeStage
  readonly checkInDone: boolean
  readonly waitingForApartment: boolean
  /** isDepartureDay at the same instant. */
  readonly departureDay: boolean
}): HomeNextStep {
  if (input.stage === 'after_stay') return 'thanks'
  if (!input.checkInDone) return 'check_in'
  if (input.waitingForApartment) return 'confirming'
  if (input.stage !== 'during_stay') return 'see_code'
  return input.departureDay ? 'check_out' : 'enjoy'
}

async function apartmentNameOf(
  db: AppDb,
  apartmentId: string | null,
): Promise<string | null> {
  if (apartmentId === null) return null
  const apartments = await listApartments(db)
  return apartments.find((a) => a.id === apartmentId)?.name ?? null
}

/**
 * The instructions of the access points the guest may see now (text shows by each point's `show_from`), never a code:
 * only names and instruction texts are read into the result. A point with a code (an entrance with a static code, a
 * keypad door) gives its text too, before check-in as well, so "Getting here" matches the access page (decision 97,
 * spec 3.4). The lockbox fallback stays on the access page.
 */
async function directionsOf(
  deps: LoadGuestHomeDeps,
  loaded: NonNullable<Awaited<ReturnType<typeof loadAccessStay>>>,
  now: Date,
): Promise<readonly HomeDirection[]> {
  const { stay } = loaded
  const window = codeWindow(stay)
  const data = await loadGuestAccessData(deps.db, deps.cipher, stay)
  const view = guestAccessView({
    stay,
    window: window.ok ? window.value : null,
    accessPoints: data.accessPoints,
    grants: data.grants,
    now,
  })
  const ids = view.items
    .filter((item) => !item.isFallback)
    .map((item) => item.accessPointId)
  const contents = await loadAccessPointContent(deps.db, deps.cipher, ids)
  return ids.flatMap((id) => {
    const content = contents.get(id)
    return content?.instructions
      ? [
          {
            name: content.name,
            label: content.label,
            instructions: content.instructions,
          },
        ]
      : []
  })
}

/** The home page and the stay it was built from, so the page's other lists need not load the stay again. */
export interface GuestHomePage {
  readonly result: GuestHomeResult
  readonly stay: AccessStay
}

export async function loadGuestHomePage(
  input: { readonly stayId: string; readonly held: boolean },
  deps: LoadGuestHomeDeps,
): Promise<GuestHomePage | null> {
  const now = deps.now()
  const loaded = await loadAccessStay(
    deps.db,
    deps.cipher,
    input.stayId,
    deps.stayTimes,
  )
  if (loaded === null) return null
  const { stay } = loaded
  const isBooked = stay.status === 'confirmed' && stay.noShowAt === null
  if (input.held || !isBooked) return { result: { kind: 'notice' }, stay }
  const stage = homeStage(stay, now)
  const checkInDone =
    stay.checkInStatus === 'completed' || stay.checkInStatus === 'released'
  const waitingForApartment = isWaitingForApartment(stay)
  // Use the same release and check-out gates as a private apartment guide. Never use a
  // client-supplied apartment id. The query also checks that the assignment has not changed.
  const [apartmentName, directions, wifi] = await Promise.all([
    apartmentNameOf(deps.db, stay.apartmentId),
    stage === 'after_stay'
      ? Promise.resolve<readonly HomeDirection[]>([])
      : directionsOf(deps, loaded, now),
    checkInDone && stage !== 'after_stay' && stay.apartmentId !== null
      ? getStayWifi(deps.db, deps.cipher, stay.id, stay.apartmentId)
      : null,
  ])
  const home: GuestHome = {
    stage,
    nextStep: homeNextStep({
      stage,
      checkInDone,
      waitingForApartment,
      departureDay: isDepartureDay(stay, now),
    }),
    arrivalOn: stay.arrivalOn,
    departureOn: stay.departureOn,
    checkInAt: stay.checkInAt?.toISOString() ?? null,
    checkOutAt: stay.checkOutAt?.toISOString() ?? null,
    apartmentName,
    ...(wifi
      ? {
          wifi: {
            ...wifi,
            until:
              stay.checkOutAt?.getTime() ??
              endOfSofiaDay(stay.departureOn).getTime() + 1,
            serverNow: now.getTime(),
          },
        }
      : {}),
    waitingForApartment,
    checkInDone,
    hasBookingChat: hasPlatformChat(loaded.record.channel),
    directions,
  }
  return { result: { kind: 'home', home }, stay }
}
