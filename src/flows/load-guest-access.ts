// What the guest access page shows (architecture 7.3, product spec 3.4): `guestAccessView` picks the items from the
// stay's grants and access points; this flow decrypts only what is shown (the PIN of a shown grant, a static or
// lockbox code, the instructions) and records the first time each code was shown on this page (`first_shown_at`).
// A successful chat send also protects the PIN. Never logs a code. The first time the lockbox fallback is shown
// because no code is confirmed, the stay's `fallback_shown_at` is set (once) and a `lockbox_code_shown` audit row
// is written per fallback point shown.
import { addDays, sofiaWallTime } from '#/shared/sofia-time'
import { codeWindow, guestAccessView, wasShown } from '#/modules/access'
import {
  loadAccessPointContent,
  loadGuestAccessData,
  markGrantShown,
} from '#/modules/access/index.server'
import type { AccessPointContent } from '#/modules/access/index.server'
import type {
  CodeWindow,
  FallbackReason,
  Grant,
  GuestAccessView,
  ShownAccessPoint,
} from '#/modules/access'
import { recordAudit } from '#/modules/audit/index.server'
import { markFallbackShown } from '#/modules/stays/index.server'
import type { StayTimeSettings } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { loadAccessStay } from './access-support'
import { arrivalForStay, guideStageOf, visibleGuideLinks } from './guest-guides'
import type { GuestArrival, GuestGuideLink } from './guest-guides'

export interface LoadGuestAccessDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly stayTimes: StayTimeSettings
}

export type GuestCode =
  | { readonly kind: 'none' }
  | { readonly kind: 'after_check_in' }
  | { readonly kind: 'preparing' }
  | { readonly kind: 'pin'; readonly pin: string }
  | { readonly kind: 'static'; readonly code: string }

export interface GuestAccessItem {
  readonly accessPointId: string
  readonly name: string
  /** The name in both languages; the page shows it with accessPointTitle, falling back to `name`. */
  readonly label: AccessPointContent['label']
  readonly isFallback: boolean
  readonly instructions: AccessPointContent['instructions']
  readonly code: GuestCode
  /** The guest saw an earlier code for this door and this one differs ("your code has changed"). */
  readonly codeChanged: boolean
  /** The guide the owner linked to this way in, when the guest may see it now. */
  readonly guide: GuestGuideLink | null
}

export interface GuestAccessPage {
  readonly kind: GuestAccessView['kind']
  readonly arrival?: GuestArrival
  readonly items: readonly GuestAccessItem[]
  readonly fallback: FallbackReason | null
  readonly canReportCodeNotWorking: boolean
  /** When "Code not working?" may be pressed (the page re-checks it against its clock); null when it never may. */
  readonly reportWindow: CodeWindow | null
  /** The lead guest's check-in is done or the owner released access: codes can show. */
  readonly isCheckedIn: boolean
  /** The stay is over: the page shows no code and does not promise one after check-in. */
  readonly isAfterCheckOut: boolean
  /** Effective check-out, or the end of the Sofia departure day when times are unset. */
  readonly accessUntil: Date
  /** The stay's code window (shown as "valid from ... until ..."); null when times are not set. */
  readonly window: CodeWindow | null
}

function codeOf(
  item: ShownAccessPoint,
  content: AccessPointContent | undefined,
  grants: ReadonlyMap<string, Grant>,
): GuestCode {
  const { code } = item
  if (code.kind === 'static') {
    const value = content?.staticCode ?? null
    return value === null ? { kind: 'none' } : { kind: 'static', code: value }
  }
  if (code.kind !== 'grant') return code
  const pin = grants.get(code.grantId)?.pin ?? null
  return pin === null ? { kind: 'preparing' } : { kind: 'pin', pin }
}

/** A changed code is announced on its first showing and for this long after it. */
const CODE_CHANGED_NOTICE_HOURS = 24
const MS_PER_HOUR = 3_600_000

/**
 * "Your code has changed": the shown PIN replaces one the guest had seen, and is a different number. Announced when
 * the new PIN is first shown and for a day after, so a reload does not lose it (spec 3.4).
 */
function isCodeChanged(
  item: ShownAccessPoint,
  grants: ReadonlyMap<string, Grant>,
  now: Date,
): boolean {
  if (item.code.kind !== 'grant') return false
  const grant = grants.get(item.code.grantId)
  const replaced =
    grant?.replacesGrantId == null
      ? undefined
      : grants.get(grant.replacesGrantId)
  if (grant === undefined || !replaced || !wasShown(replaced)) return false
  if (replaced.pin !== null && replaced.pin === grant.pin) return false
  return (
    grant.firstShownAt === null ||
    now.getTime() - grant.firstShownAt.getTime() <
      CODE_CHANGED_NOTICE_HOURS * MS_PER_HOUR
  )
}

/** The grants whose PIN the page shows now: their protection starts with the first showing. */
function shownGrantIds(
  view: GuestAccessView,
  grants: ReadonlyMap<string, Grant>,
): readonly string[] {
  return view.items.flatMap((item) => {
    if (item.code.kind !== 'grant') return []
    const grant = grants.get(item.code.grantId)
    return grant?.pin != null && grant.firstShownAt === null ? [grant.id] : []
  })
}

/** `fallback_shown_at` once, with one audit row per fallback point shown, in one transaction. */
async function recordFallbackShown(
  db: AppDb,
  stayId: string,
  view: GuestAccessView,
  now: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    if (!(await markFallbackShown(tx, stayId, now))) return
    for (const item of view.items.filter((i) => i.isFallback)) {
      await recordAudit(tx, {
        actor: 'guest',
        action: 'lockbox_code_shown',
        subjectType: 'stay',
        subjectId: stayId,
        details: { accessPointId: item.accessPointId },
      })
    }
  })
}

export async function loadGuestAccess(
  input: {
    readonly stayId: string
    readonly held?: boolean
    readonly linkUntil?: number
  },
  deps: LoadGuestAccessDeps,
): Promise<GuestAccessPage | null> {
  const now = deps.now()
  const loaded = await loadAccessStay(
    deps.db,
    deps.cipher,
    input.stayId,
    deps.stayTimes,
  )
  if (loaded === null) return null
  const { stay } = loaded
  const window = codeWindow(stay)
  const data = await loadGuestAccessData(deps.db, deps.cipher, stay)
  const view = guestAccessView({
    stay,
    window: window.ok ? window.value : null,
    accessPoints: data.accessPoints,
    grants: data.grants,
    now,
    checkInCompletedAt: loaded.checkInCompletedAt,
  })
  const grants = new Map(data.grants.map((g) => [g.id, g]))
  const contents = await loadAccessPointContent(
    deps.db,
    deps.cipher,
    view.items.map((i) => i.accessPointId),
  )
  // Marking the shown PINs (writes to grants) and reading the guides do not depend on each other.
  const stage = guideStageOf(stay, input.held ?? false, now)
  const [, guides, arrival] = await Promise.all([
    Promise.all(
      shownGrantIds(view, grants).map((grantId) =>
        markGrantShown(deps.db, grantId, now),
      ),
    ),
    visibleGuideLinks(
      deps.db,
      stage,
      [...contents.values()].flatMap((c) => (c.guideId ? [c.guideId] : [])),
    ),
    arrivalForStay(deps.db, stay, stage, input.linkUntil, now),
  ])
  const fallback = view.kind === 'access' ? view.fallback : null
  if (fallback === 'code_not_confirmed' && stay.fallbackShownAt === null)
    await recordFallbackShown(deps.db, stay.id, view, now)
  return {
    kind: view.kind,
    ...(arrival ? { arrival } : {}),
    items: view.items.map((item) => {
      const content = contents.get(item.accessPointId)
      return {
        accessPointId: item.accessPointId,
        name: content?.name ?? '',
        label: content?.label ?? null,
        isFallback: item.isFallback,
        instructions: content?.instructions ?? null,
        code: codeOf(item, content, grants),
        codeChanged: isCodeChanged(item, grants, now),
        guide: content?.guideId ? (guides.get(content.guideId) ?? null) : null,
      }
    }),
    fallback,
    canReportCodeNotWorking:
      view.kind === 'access' && view.canReportCodeNotWorking,
    reportWindow: view.kind === 'access' ? view.reportWindow : null,
    window: window.ok ? window.value : null,
    accessUntil: window.ok
      ? window.value.endsAt
      : sofiaWallTime(addDays(stay.departureOn, 1), '00:00'),
    isAfterCheckOut: view.kind === 'access' && view.isAfterCheckOut,
    isCheckedIn:
      stay.checkInStatus === 'completed' || stay.checkInStatus === 'released',
  }
}
