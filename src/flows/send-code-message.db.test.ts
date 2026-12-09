// The door code in the platform chat against a real Postgres and the fake messenger: sent exactly once after check-in
// and confirmation, retried after a failure, never for a released stay, sent again after "New door code", and the
// PIN never in the logs.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createFakeAccessProvider } from '#/integrations/fakes/access-provider'
import { createFakeGuestMessenger } from '#/integrations/fakes/guest-messenger'
import type { FakeGuestMessenger } from '#/integrations/fakes/guest-messenger'
import {
  DAY_BEFORE,
  DEV_A10,
  PREFIX,
  SETTINGS,
  TIMES,
  auditRows,
  captureLogs,
  cipher,
  completeCheckIn,
  confirmCodes,
  db,
  grantsOf,
  insertPoint,
  insertStay,
  minutesAfter,
  onlyGrant,
  reconcileDepsAt,
  releaseCheckIn,
  resetTables,
  sequenceRandom,
  updateStay,
} from './access-flows.test-support'
import { markCodeSentByHand } from './mark-code-sent-by-hand'
import { newDoorCode } from './new-door-code'
import { reconcileAccess } from './reconcile-access'
import { sendCodeMessages } from './send-code-message'

const NOW = minutesAfter(DAY_BEFORE, 30)

const depsAt = (messenger: FakeGuestMessenger, now: Date = NOW) => ({
  db,
  cipher,
  messenger,
  now: () => now,
  stayTimes: TIMES,
})

const keypad = () => createFakeAccessProvider({ keypads: { [DEV_A10]: [] } })

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('sendCodeMessages', () => {
  test('sends the confirmed code once check-in is complete, exactly once over several runs', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())
    await completeCheckIn(stay.id, DAY_BEFORE)
    const messenger = createFakeGuestMessenger()
    const grant = await onlyGrant(stay.id)

    const first = await sendCodeMessages(depsAt(messenger))
    await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 5)))
    await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 10)))

    expect(first.sent).toBe(1)
    expect(messenger.sent).toHaveLength(1)
    expect(messenger.sent[0]?.bookingId).toBe(stay.bookingId)
    expect(messenger.sent[0]?.text).toContain(`A10 door: ${String(grant.pin)}`)
    expect((await onlyGrant(stay.id)).chatSentAt).toEqual(NOW)
  })

  test('waits for check-in: nothing before, sent right after', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())
    const messenger = createFakeGuestMessenger()

    await sendCodeMessages(depsAt(messenger))
    expect(messenger.attempts).toBe(0)
    await completeCheckIn(stay.id, NOW)
    await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 1)), {
      stayIds: [stay.id],
    })

    expect(messenger.sent).toHaveLength(1)
  })

  test('a released stay is not sent the code automatically (decision 118)', async () => {
    await insertPoint()
    const stay = await insertStay()
    await releaseCheckIn(stay.id, DAY_BEFORE)
    await confirmCodes(keypad())
    const messenger = createFakeGuestMessenger()

    await sendCodeMessages(depsAt(messenger))

    expect(messenger.attempts).toBe(0)
    expect((await onlyGrant(stay.id)).chatSentAt).toBeNull()
  })

  test('a refused send is not marked and goes out on the next run', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())
    await completeCheckIn(stay.id, DAY_BEFORE)
    const messenger = createFakeGuestMessenger()
    messenger.failNext({ kind: 'rejected', detail: 'fake refusal' })

    const failed = await sendCodeMessages(depsAt(messenger))
    expect(failed.failures).toEqual([{ stayId: stay.id, kind: 'rejected' }])
    expect((await onlyGrant(stay.id)).chatSentAt).toBeNull()

    await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 5)))

    expect(messenger.sent).toHaveLength(1)
    expect((await onlyGrant(stay.id)).chatSentAt).not.toBeNull()
  })

  test('after "New door code" the new code is sent once it is confirmed', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypad()
    await confirmCodes(provider)
    await completeCheckIn(stay.id, DAY_BEFORE)
    const messenger = createFakeGuestMessenger()
    await sendCodeMessages(depsAt(messenger))
    await newDoorCode(
      { stayId: stay.id },
      {
        db,
        cipher,
        now: () => minutesAfter(NOW, 1),
        settings: SETTINGS,
        stayTimes: TIMES,
        prefix: PREFIX,
        random: sequenceRandom('2648173'),
      },
    )
    await confirmCodes(provider, minutesAfter(NOW, 2))

    await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 10)))

    const fresh = (await grantsOf(stay.id)).find(
      (g) => g.status === 'confirmed',
    )
    expect(messenger.sent).toHaveLength(2)
    expect(messenger.sent[1]?.text).toContain(String(fresh?.pin))
  })

  test('never logs the message text or the PIN', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())
    await completeCheckIn(stay.id, DAY_BEFORE)
    const messenger = createFakeGuestMessenger()
    messenger.failNext({ kind: 'rejected', detail: 'fake refusal' })

    const logs = await captureLogs(async () => {
      await sendCodeMessages(depsAt(messenger))
      await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 5)))
    })

    const { pin } = await onlyGrant(stay.id)
    expect(messenger.sent).toHaveLength(1)
    expect(logs).toContain('code_messages')
    expect(logs).not.toContain(String(pin))
    expect(logs).not.toContain('door code')
  })

  test('a code the stay no longer wants is not sent: the stay was cancelled before the reconciler retired it', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())
    await completeCheckIn(stay.id, DAY_BEFORE)
    await updateStay(stay.id, { status: 'cancelled' })
    const messenger = createFakeGuestMessenger()

    const result = await sendCodeMessages(depsAt(messenger))

    expect(messenger.attempts).toBe(0)
    expect(result.gaveUp).toEqual([])
  })

  test('a direct booking has no platform chat: nothing is sent and nothing is reported for code_chat_failed', async () => {
    await insertPoint()
    const stay = await insertStay()
    await db.execute(
      sql`update stay set channel = 'direct' where id = ${stay.id}`,
    )
    await confirmCodes(keypad())
    await completeCheckIn(stay.id, DAY_BEFORE)
    const messenger = createFakeGuestMessenger()

    const runs = [
      await sendCodeMessages(depsAt(messenger)),
      await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 5))),
      await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 10))),
    ]

    expect(messenger.attempts).toBe(0)
    expect(runs.flatMap((r) => r.gaveUp)).toEqual([])
    expect((await onlyGrant(stay.id)).chatSentAt).toBeNull()
  })

  test("a guest who checked in in Bulgarian gets the door's Bulgarian name in the message", async () => {
    await insertPoint()
    await db.execute(
      sql`update access_point set label = ${JSON.stringify({ en: 'A10 door', bg: 'Врата A10' })}::jsonb`,
    )
    const stay = await insertStay()
    await confirmCodes(keypad())
    await completeCheckIn(stay.id, DAY_BEFORE)
    await db.execute(
      sql`update check_in set locale = 'bg' where stay_id = ${stay.id}`,
    )
    const messenger = createFakeGuestMessenger()
    const grant = await onlyGrant(stay.id)

    await sendCodeMessages(depsAt(messenger))

    expect(messenger.sent[0]?.text).toContain(`Врата A10: ${String(grant.pin)}`)
  })

  test('a code for dates the stay no longer has is not sent', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())
    await completeCheckIn(stay.id, DAY_BEFORE)
    await updateStay(stay.id, { checkOutAt: new Date('2027-01-12T12:00:00Z') })
    const messenger = createFakeGuestMessenger()

    await sendCodeMessages(depsAt(messenger))

    expect(messenger.attempts).toBe(0)
  })
})

describe('chat send attempts', () => {
  async function readyToSend() {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())
    await completeCheckIn(stay.id, DAY_BEFORE)
    return stay
  }

  test('three refusals: the step gives up and reports the stay for code_chat_failed; no fourth try', async () => {
    const stay = await readyToSend()
    const messenger = createFakeGuestMessenger()
    messenger.failAlways({ kind: 'rejected', detail: 'fake refusal' })

    const runs = []
    for (const minutes of [0, 5, 10, 15, 20])
      runs.push(
        await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, minutes))),
      )

    expect(messenger.attempts).toBe(3)
    expect(runs[1]?.gaveUp).toEqual([])
    expect(runs[2]?.gaveUp).toEqual([stay.id])
    expect(runs[4]?.gaveUp).toEqual([stay.id])
    expect((await onlyGrant(stay.id)).chatSentAt).toBeNull()
  })

  test('a timeout may have delivered it: wait 30 minutes before trying again, at most 3 tries, then give up', async () => {
    const stay = await readyToSend()
    const messenger = createFakeGuestMessenger()
    messenger.failAlways({ kind: 'network', detail: 'fake network down' })

    await sendCodeMessages(depsAt(messenger))
    await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 5)))
    await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 25)))
    expect(messenger.attempts).toBe(1)
    await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 30)))
    expect(messenger.attempts).toBe(2)
    await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 60)))
    const last = await sendCodeMessages(
      depsAt(messenger, minutesAfter(NOW, 120)),
    )

    expect(messenger.attempts).toBe(3)
    expect(last.gaveUp).toEqual([stay.id])
  })

  test('sent after a refusal: reported no more, and its attempts are forgotten', async () => {
    const stay = await readyToSend()
    const messenger = createFakeGuestMessenger()
    messenger.failNext({ kind: 'rejected', detail: 'fake refusal' })
    messenger.failNext({ kind: 'rejected', detail: 'fake refusal' })

    await sendCodeMessages(depsAt(messenger))
    await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 5)))
    const sent = await sendCodeMessages(
      depsAt(messenger, minutesAfter(NOW, 10)),
    )

    expect(sent).toMatchObject({ sent: 1, gaveUp: [] })
    expect((await onlyGrant(stay.id)).chatSentAt).not.toBeNull()
    const left = await db.execute(
      sql`select key from integration_state where key like 'access.chat.%'`,
    )
    expect(left.rows).toEqual([])
  })

  test('a given-up stay that no longer wants the code is reported no more', async () => {
    const stay = await readyToSend()
    const messenger = createFakeGuestMessenger()
    messenger.failAlways({ kind: 'unauthorized', detail: 'fake' })
    for (const minutes of [0, 5, 10])
      await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, minutes)))
    await updateStay(stay.id, { status: 'cancelled' })
    await reconcileAccess(reconcileDepsAt(keypad(), minutesAfter(NOW, 12)))

    const after = await sendCodeMessages(
      depsAt(messenger, minutesAfter(NOW, 15)),
    )

    expect(after.gaveUp).toEqual([])
  })

  test('Beds24 rate-limited: maybe sent, so wait 30 minutes; no give-up after three quick tries (design note 1)', async () => {
    const stay = await readyToSend()
    const messenger = createFakeGuestMessenger()
    messenger.failAlways({ kind: 'rate_limited', detail: 'fake credits' })

    const runs = []
    for (const minutes of [0, 5, 10, 15, 20, 25])
      runs.push(
        await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, minutes))),
      )

    expect(messenger.attempts).toBe(1)
    expect(runs.every((r) => r.gaveUp.length === 0)).toBe(true)
    await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, 30)))
    expect(messenger.attempts).toBe(2)
    expect((await onlyGrant(stay.id)).chatSentAt).toBeNull()
  })
})

describe('the owner sent the code by hand (design note 2)', () => {
  async function givenUp() {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())
    await completeCheckIn(stay.id, DAY_BEFORE)
    const messenger = createFakeGuestMessenger()
    messenger.failAlways({ kind: 'rejected', detail: 'fake refusal' })
    for (const minutes of [0, 5, 10])
      await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, minutes)))
    return { stay, messenger }
  }

  test('the step stops trying, the stay is no longer reported, and the action is audited', async () => {
    const { stay, messenger } = await givenUp()
    const grant = await onlyGrant(stay.id)

    const marked = await markCodeSentByHand(db, {
      stayId: stay.id,
      now: minutesAfter(NOW, 12),
    })
    messenger.succeedAgain()
    const runs = []
    for (const minutes of [15, 20, 60, 24 * 60])
      runs.push(
        await sendCodeMessages(depsAt(messenger, minutesAfter(NOW, minutes))),
      )

    expect(marked).toEqual({ ok: true, value: { grantIds: [grant.id] } })
    expect(runs.map((r) => r.gaveUp)).toEqual([[], [], [], []])
    expect(messenger.attempts).toBe(3)
    expect(await auditRows()).toEqual([
      { action: 'code_sent_by_hand', details: { grantId: grant.id } },
    ])
  })

  test('nothing given up for the stay: refused, nothing written', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())

    const marked = await markCodeSentByHand(db, { stayId: stay.id, now: NOW })

    expect(marked).toEqual({ ok: false, error: 'nothing_given_up' })
    expect(await auditRows()).toEqual([])
  })
})
