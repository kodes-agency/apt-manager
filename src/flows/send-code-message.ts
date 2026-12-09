// The door code in the platform chat (decision 94; data-model `chat_sent_at`): once check-in is complete and the
// code is confirmed, one message per stay with every code that `chatDecision` says to send (only codes the stay still
// wants: booked, its door, its window, and only for a booking channel with a platform chat), through the GuestMessenger port (Beds24 message API). Once, with at most one
// duplicate: the grants are marked with `markChatSent` right after a successful send, and the flow runs inside the
// 5-minute job's lease, so two runs never send at the same time. A crash between the send and the mark sends the
// message once more on the next run, which then marks it; it is never resent beyond that. (A write-ahead mark would
// close that gap but count a refused send twice.) A failed send is counted per grant (code-chat-attempts.ts): a
// refusal is retried next run, an unknown outcome or a Beds24 rate limit after a 30-minute wait; after 3 of either the
// step gives up and the stay is reported for the owner's `code_chat_failed` alert, until the owner marks the code as
// sent by hand (mark-code-sent-by-hand.ts). A changed code is not sent (decision 67); the
// reconciler's `codeChanges` tells the owner. Never logs the text or a PIN.
import { accessPointTitle, chatDecision, codeWindow } from '#/modules/access'
import {
  listAccessPoints,
  loadAccessPointContent,
  loadGrantsForStay,
  loadReconcilerGrants,
  markChatSent,
} from '#/modules/access/index.server'
import type { AccessPointContent } from '#/modules/access/index.server'
import type {
  AccessPoint,
  AccessPointKind,
  CodeWindow,
  Grant,
  GuestMessenger,
  GuestMessengerErrorKind,
} from '#/modules/access'
import { getCheckIn } from '#/modules/check-in/index.server'
import type { CheckInLocale } from '#/modules/check-in'
import type { StayTimeSettings } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logError, logInfo } from '#/platform/log'
import { sofiaDateOf, sofiaTimeOf } from '#/shared/sofia-time'
import { loadAccessStay } from './access-support'
import type { LoadedStay } from './access-support'
import {
  afterFailure,
  chatReadiness,
  forgetChatAttempts,
  keepChatAttemptsOnly,
  readChatAttempts,
  saveChatAttempts,
} from './code-chat-attempts'
import type { ChatReadiness } from './code-chat-attempts'

export interface SendCodeMessageDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly messenger: GuestMessenger
  readonly now: () => Date
  readonly stayTimes: StayTimeSettings
}

export interface SendCodeMessagesResult {
  readonly sent: number
  readonly failures: ReadonlyArray<{
    readonly stayId: string
    readonly kind: GuestMessengerErrorKind
  }>
  /** Stays with a code the step gave up sending: the owner sends it by hand (`code_chat_failed`). */
  readonly gaveUp: readonly string[]
  /** Stays the step could not judge this run (an error while handling them): their alert stays as it is. */
  readonly unjudgedStayIds: readonly string[]
  /** False when the run was narrowed to some stays: the others were not judged. */
  readonly allStaysJudged: boolean
}

export interface ChatCode {
  /** The access point's name; when empty, the line names the point's kind instead. */
  readonly name: string
  readonly kind: AccessPointKind
  readonly pin: string
  /** The grant's own window (its start may be later than check-in when it was created late). */
  readonly window: CodeWindow
}

interface ChatWords {
  readonly intro: string
  readonly valid: (from: string, until: string) => string
  /** What a door is called when its access point has no name. */
  readonly kinds: Readonly<Record<AccessPointKind, string>>
}

const TEXT = {
  en: {
    intro: 'Your door code is ready.',
    valid: (from: string, until: string) =>
      `Valid from ${from} until ${until} (local time).`,
    kinds: {
      apartment_door: 'Apartment door',
      building_entrance: 'Building entrance',
      lockbox: 'Lockbox',
      other: 'Door',
    },
  },
  bg: {
    intro: 'Кодът за вратата е готов.',
    valid: (from: string, until: string) =>
      `Валиден от ${from} до ${until} (местно време).`,
    kinds: {
      apartment_door: 'Врата на апартамента',
      building_entrance: 'Входна врата на сградата',
      lockbox: 'Кутия за ключове',
      other: 'Врата',
    },
  },
} as const satisfies Readonly<Record<CheckInLocale, ChatWords>>

function sofiaStamp(instant: Date): string {
  const [, month, day] = sofiaDateOf(instant).split('-')
  return `${day}.${month} ${sofiaTimeOf(instant)}`
}

const sameWindow = (a: CodeWindow, b: CodeWindow): boolean =>
  a.startsAt.getTime() === b.startsAt.getTime() &&
  a.endsAt.getTime() === b.endsAt.getTime()

/**
 * The chat message: one line per door, then the validity in Sofia time; when the codes' windows differ, each code is
 * followed by its own. Holds PINs: never log it.
 */
export function codeMessageText(
  locale: CheckInLocale,
  codes: readonly ChatCode[],
): string {
  const text = TEXT[locale]
  const validity = (w: CodeWindow) =>
    text.valid(sofiaStamp(w.startsAt), sofiaStamp(w.endsAt))
  const first = codes.at(0)
  const shared =
    first !== undefined &&
    codes.every((c) => sameWindow(c.window, first.window))
  // A point saved without a name is called by its kind, so no line is a bare ": 1234".
  const line = (c: ChatCode) =>
    `${c.name.trim() === '' ? text.kinds[c.kind] : c.name}: ${c.pin}`
  const lines = shared
    ? [...codes.map(line), validity(first.window)]
    : codes.flatMap((c) => [line(c), validity(c.window)])
  return [text.intro, ...lines].join('\n')
}

/** The kind of a grant's access point; `other` (a plain "Door") when the point is not in the list. */
export function kindOf(
  points: readonly Pick<AccessPoint, 'id' | 'kind'>[],
  accessPointId: string,
): AccessPointKind {
  return points.find((p) => p.id === accessPointId)?.kind ?? 'other'
}

interface StayOutcome {
  readonly sent: boolean
  readonly failure: GuestMessengerErrorKind | null
  readonly gaveUp: boolean
  /** Grants still waiting for the chat (their attempts are kept). */
  readonly waiting: readonly string[]
}

/** The door's name in the guest's language (its Bulgarian title when one is saved); empty when the point is gone. */
export function chatTitleOf(
  content: Pick<AccessPointContent, 'name' | 'label'> | undefined,
  locale: CheckInLocale,
): string {
  return content === undefined ? '' : accessPointTitle(content, locale)
}

async function composeText(
  deps: SendCodeMessageDeps,
  loaded: LoadedStay,
  grants: readonly Grant[],
  points: readonly AccessPoint[],
): Promise<string> {
  const contents = await loadAccessPointContent(
    deps.db,
    deps.cipher,
    grants.map((g) => g.accessPointId),
  )
  const locale = (await getCheckIn(deps.db, loaded.stay.id))?.locale ?? 'en'
  const codes = grants.flatMap((g): ChatCode[] =>
    g.pin === null
      ? []
      : [
          {
            name: chatTitleOf(contents.get(g.accessPointId), locale),
            kind: kindOf(points, g.accessPointId),
            pin: g.pin,
            window: { startsAt: g.startsAt, endsAt: g.endsAt },
          },
        ],
  )
  return codeMessageText(locale, codes)
}

/** The stay's grants the chat should carry now, each with how its earlier attempts went. */
async function wantedGrants(
  deps: SendCodeMessageDeps,
  loaded: LoadedStay,
  points: readonly AccessPoint[],
  now: Date,
): Promise<
  ReadonlyArray<{ readonly grant: Grant; readonly readiness: ChatReadiness }>
> {
  const stayGrants = await loadGrantsForStay(
    deps.db,
    deps.cipher,
    loaded.stay.id,
  )
  const window = codeWindow(loaded.stay)
  const toSend = stayGrants.filter(
    (grant) =>
      grant.pin !== null &&
      chatDecision({
        grant,
        stayGrants,
        stay: loaded.stay,
        channel: loaded.record.channel,
        window: window.ok ? window.value : null,
        accessPoints: points,
        now,
      }) === 'send',
  )
  const result = []
  for (const grant of toSend) {
    const attempts = await readChatAttempts(deps.db, grant.id)
    result.push({ grant, readiness: chatReadiness(attempts, now) })
  }
  return result
}

async function recordFailure(
  deps: SendCodeMessageDeps,
  grants: readonly Grant[],
  kind: GuestMessengerErrorKind,
  now: Date,
): Promise<boolean> {
  let gaveUp = false
  for (const grant of grants) {
    const next = afterFailure(
      await readChatAttempts(deps.db, grant.id),
      kind,
      now,
    )
    await saveChatAttempts(deps.db, grant.id, next)
    gaveUp = gaveUp || chatReadiness(next, now) === 'gave_up'
  }
  return gaveUp
}

async function sendForStay(
  deps: SendCodeMessageDeps,
  stayId: string,
  points: readonly AccessPoint[],
  now: Date,
): Promise<StayOutcome> {
  const none: StayOutcome = {
    sent: false,
    failure: null,
    gaveUp: false,
    waiting: [],
  }
  const loaded = await loadAccessStay(
    deps.db,
    deps.cipher,
    stayId,
    deps.stayTimes,
  )
  if (loaded === null) return none
  const wanted = await wantedGrants(deps, loaded, points, now)
  const waiting = wanted.map((w) => w.grant.id)
  const gaveUpBefore = wanted.some((w) => w.readiness === 'gave_up')
  const ready = wanted
    .filter((w) => w.readiness === 'ready')
    .map((w) => w.grant)
  if (ready.length === 0) return { ...none, gaveUp: gaveUpBefore, waiting }
  const text = await composeText(deps, loaded, ready, points)
  const result = await deps.messenger.sendGuestMessage({
    bookingId: loaded.record.beds24BookingId,
    text,
  })
  if (!result.ok) {
    logError('code_message_failed', null, { stayId, kind: result.error.kind })
    const gaveUpNow = await recordFailure(deps, ready, result.error.kind, now)
    return {
      sent: false,
      failure: result.error.kind,
      gaveUp: gaveUpBefore || gaveUpNow,
      waiting,
    }
  }
  await deps.db.transaction(async (tx) => {
    for (const grant of ready) await markChatSent(tx, grant.id, now)
  })
  await forgetChatAttempts(
    deps.db,
    ready.map((g) => g.id),
  )
  return {
    sent: true,
    failure: null,
    gaveUp: gaveUpBefore,
    waiting: waiting.filter((id) => !ready.some((g) => g.id === id)),
  }
}

/** Stays with a confirmed, not held code not sent in the chat yet; `stayIds` narrows it (e.g. right after check-in). */
async function candidateStays(
  deps: SendCodeMessageDeps,
  now: Date,
  stayIds: readonly string[] | undefined,
): Promise<readonly string[]> {
  const grants = await loadReconcilerGrants(deps.db, deps.cipher, { now })
  const ids = grants
    .filter(
      (g) => g.status === 'confirmed' && !g.revokeHeld && g.chatSentAt === null,
    )
    .map((g) => g.stayId)
    .filter((id) => stayIds === undefined || stayIds.includes(id))
  return [...new Set(ids)]
}

interface RunState {
  readonly result: SendCodeMessagesResult
  readonly waiting: readonly string[]
}

function addOutcome(
  state: RunState,
  stayId: string,
  outcome: StayOutcome,
): RunState {
  const { result } = state
  return {
    result: {
      ...result,
      sent: result.sent + (outcome.sent ? 1 : 0),
      failures:
        outcome.failure === null
          ? result.failures
          : [...result.failures, { stayId, kind: outcome.failure }],
      gaveUp: outcome.gaveUp ? [...result.gaveUp, stayId] : result.gaveUp,
    },
    waiting: [...state.waiting, ...outcome.waiting],
  }
}

export async function sendCodeMessages(
  deps: SendCodeMessageDeps,
  options: { readonly stayIds?: readonly string[] } = {},
): Promise<SendCodeMessagesResult> {
  const now = deps.now()
  const stayIds = await candidateStays(deps, now, options.stayIds)
  const points = await listAccessPoints(deps.db)
  let state: RunState = {
    result: {
      sent: 0,
      failures: [],
      gaveUp: [],
      unjudgedStayIds: [],
      allStaysJudged: options.stayIds === undefined,
    },
    waiting: [],
  }
  for (const stayId of stayIds) {
    try {
      state = addOutcome(
        state,
        stayId,
        await sendForStay(deps, stayId, points, now),
      )
    } catch (error) {
      logError('code_message_stay_failed', error, { stayId })
      state = {
        ...state,
        result: {
          ...state.result,
          unjudgedStayIds: [...state.result.unjudgedStayIds, stayId],
        },
      }
    }
  }
  const { result } = state
  // Only a full, clean run knows every grant still waiting; the attempts of the others are dropped.
  if (result.allStaysJudged && result.unjudgedStayIds.length === 0)
    await keepChatAttemptsOnly(deps.db, state.waiting)
  logInfo('code_messages', {
    stays: stayIds.length,
    sent: result.sent,
    failed: result.failures.length,
    gaveUp: result.gaveUp.length,
    unjudged: result.unjudgedStayIds.length,
  })
  return result
}
