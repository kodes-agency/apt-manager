import { sql } from 'drizzle-orm'
import type { PushChoice } from '#/modules/owner-push'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import * as activityQuery from './list-upcoming-stays'
import { schedulesFor } from './scheduled/schedules'
import { createJobLease } from '#/platform/jobs/lease'
import { EVERY_5_MINUTES, runEvery5Minutes } from './scheduled/every-5-minutes'
import { deliverAlertsNow, DELIVER_RETRY_MS } from './scheduled/run-now'
import {
  putStayTimes,
  testServices,
  PING_URL,
} from './scheduled/jobs.test-support'
import * as alertQuery from '#/modules/alerts/index.server'
import {
  fakeOwnerPush,
  fakePushTransport,
  pushSubscription,
} from '#/integrations/fakes/owner-push'
import { cipher, db, insertStay } from './access-flows.test-support'
import { createOwnerPush } from '#/integrations/web-push'
import { newId } from '#/shared/ids'
import { recordAudit } from '#/modules/audit/index.server'
import { listGuestActivity } from './list-upcoming-stays'
import {
  ADMIN_ORIGIN,
  fakeStayRef,
  raiseDirect,
  resetAlertTables,
} from './alert-flows.test-support'
import {
  preparePush,
  PUSH_RETRY_MS,
  changePushDevice,
  removePushDevice,
  testPushDevice,
  deliverOwnerPush,
  deliverOwnerActivity,
} from './owner-push'

const owner = 'test-owner'
const at = (n: number) => new Date(1_800_000_000_000 + n * 1000)
const deps = (n: number, push = fakeOwnerPush()) => ({
  db,
  cipher,
  now: () => at(n),
  adminOrigin: ADMIN_ORIGIN,
  ownerPush: push,
})
const setup = (n: number, endpoint: string | null = null) =>
  preparePush(owner, endpoint, deps(n))
async function subscribe(endpoint: string, preference: PushChoice = 'all') {
  const ready = await setup(1)
  if (!ready.ok) throw Error('setup failed')
  return changePushDevice(
    owner,
    {
      intent: 'pair',
      subscription: pushSubscription(endpoint),
      platform: 'iPhone',
      preference,
      applicationKey: ready.publicKey,
    },
    deps(2),
  )
}
const first = 'https://web.push.apple.com/one'
const second = 'https://web.push.apple.com/two'
async function completeWithAudit(
  stayId: string,
  actor: 'guest' | 'owner',
  when: Date,
) {
  const checkInId = newId()
  await db.execute(sql`insert into check_in(id,stay_id,status,completed_by,completed_at)
      values (${checkInId},${stayId},'completed',${actor},${when})`)
  await recordAudit(db, {
    actor,
    action: 'check_in_completed',
    subjectType: 'stay',
    subjectId: stayId,
    details: { guestCount: 1, checkInId },
  })
}
async function deviceState() {
  const result = await setup(3, first)
  if (!result.ok || !result.devices[0]) throw Error('device missing')
  return result.devices[0]
}
beforeAll(async () => {
  await db.execute(
    sql`insert into auth_user(id,name,email) values (${owner},'Test','test-owner@example.test')`,
  )
})
beforeEach(resetAlertTables)
afterAll(async () => {
  await db.execute(sql`delete from auth_user where id=${owner}`)
  await resetAlertTables()
  await db.$client.end()
})
describe('private owner push', () => {
  test('password-only testing cannot read or change devices or leave a recipient after two-step sign-in returns', async () => {
    await subscribe(first)
    const ready = await setup(3, first)
    if (!ready.ok) throw Error('setup failed')
    const trusted = ready.devices[0]
    const { ownerPush, ...disabled } = deps(4)
    expect(await preparePush(owner, first, disabled)).toEqual({ ok: false })
    expect(
      await changePushDevice(
        owner,
        {
          intent: 'pair',
          subscription: pushSubscription(second),
          platform: 'iPhone',
          preference: 'all',
          applicationKey: ready.publicKey,
        },
        disabled,
      ),
    ).toEqual({ ok: false, reason: 'unavailable' })
    expect(
      await changePushDevice(
        owner,
        {
          intent: 'edit',
          id: trusted.id,
          version: trusted.version,
          preference: 'reports',
        },
        disabled,
      ),
    ).toEqual({ ok: false, reason: 'unavailable' })
    expect(await removePushDevice(owner, trusted.id, disabled)).toBe(false)
    expect(await testPushDevice(owner, first, disabled)).toBe('missing')
    expect(await setup(5, first)).toEqual(ready)
    const { id } = await insertStay()
    await db.execute(sql`insert into guest_link(id,stay_id,token_hash,expires_at,first_opened_at)
      values (${newId()},${id},${'1'.repeat(64)},${at(900)},${at(6)})`)
    await raiseDirect({ kind: 'sync_failing', source: 'pull' }, at(7))
    await deliverOwnerPush(deps(8, ownerPush))
    await deliverOwnerActivity(deps(8, ownerPush))
    expect(
      ownerPush.calls.map((c) => [c.subscription.endpoint, c.message.kind]),
    ).toEqual([
      [first, 'alerts'],
      [first, 'opened'],
    ])
  })
  test('a second guest report while the first phone send is pending gets one follow-up before cron', async () => {
    await putStayTimes()
    await subscribe(first)
    const report = (n: number) =>
      raiseDirect(
        {
          kind: 'problem_report',
          stay: fakeStayRef(),
          reportId: newId(),
          category: 'door_access',
        },
        at(n),
      )
    const push = fakeOwnerPush()
    let release!: () => void
    const blocked = new Promise<void>((resume) => {
      release = resume
    })
    const t = testServices(at(6), {
      ...deps(6, push),
      ownerPush: {
        ...push,
        send: async (req) => {
          const result = await push.send(req)
          if (push.calls.length === 1) await blocked
          return result
        },
      },
    })
    await report(3)
    const sending = deliverOwnerPush(t.services)
    const pending: Array<() => Promise<unknown>> = []
    try {
      await expect.poll(() => push.calls.length).toBe(1)
      await report(5)
      expect(
        await deliverAlertsNow(
          t.services,
          (work, delay) => {
            expect(delay).toBe(PUSH_RETRY_MS)
            pending.push(work)
          },
          'problem_report',
        ),
      ).toBe('done')
      expect(push.calls).toHaveLength(1)
      expect(pending).toHaveLength(1)
    } finally {
      release()
      await sending
    }
    await pending[0]()
    expect(push.calls.map((c) => c.message)).toMatchObject([
      { kind: 'problem', count: 1, badge: 1 },
      { kind: 'problem', count: 1, badge: 2 },
    ])
    await deliverOwnerPush(t.services)
    expect(push.calls).toHaveLength(2)
  })
  test('a busy activity retry cannot recurse and a skipped primary tick can deliver pending activity', async () => {
    await subscribe(first)
    const { id } = await insertStay()
    await db.execute(sql`insert into guest_link(id,stay_id,token_hash,expires_at,first_opened_at)
      values (${newId()},${id},${'1'.repeat(64)},${at(900)},${at(3)})`)
    const push = fakeOwnerPush()
    const t = testServices(at(5), deps(5, push))
    const lease = createJobLease(db)
    const holder = newId()
    const pending: Array<() => Promise<unknown>> = []
    expect(await lease.take('owner-guest-activity', holder, 90)).toBe(true)
    try {
      await deliverOwnerActivity(t.services, (work, delay) => {
        expect(delay).toBe(PUSH_RETRY_MS)
        pending.push(work)
      })
      expect(pending).toHaveLength(1)
      await pending[0]()
      expect(pending).toHaveLength(1)
      expect(push.calls).toHaveLength(0)
    } finally {
      await lease.release('owner-guest-activity', holder)
    }
    expect(await lease.take(EVERY_5_MINUTES, holder, 600)).toBe(true)
    try {
      const later: Array<() => Promise<unknown>> = []
      expect(
        await runEvery5Minutes(t.services, (work) => later.push(work)),
      ).toMatchObject({ status: 'skipped' })
      expect(later).toHaveLength(1)
      await later[0]()
      expect(push.calls.map((c) => c.message.kind)).toEqual(['opened'])
    } finally {
      await lease.release(EVERY_5_MINUTES, holder)
    }
  })
  test('a blocked primary notifier cannot hold up an immediate problem push', async () => {
    await putStayTimes()
    await subscribe(first)
    await raiseDirect(
      {
        kind: 'problem_report',
        stay: fakeStayRef(),
        reportId: newId(),
        category: 'door_access',
      },
      at(4),
    )
    const push = fakeOwnerPush()
    const t = testServices(at(5), deps(5, push))
    let release!: () => void
    const blocked = new Promise<void>((resume) => {
      release = resume
    })
    let entered = false
    const delivery = deliverAlertsNow(
      {
        ...t.services,
        notifiers: {
          telegram: {
            channel: 'telegram',
            send: async (message) => {
              entered = true
              await blocked
              return t.telegram.send(message)
            },
          },
          email: t.email,
        },
      },
      () => {
        throw Error('unexpected retry')
      },
      'problem_report',
    )
    try {
      await expect.poll(() => entered).toBe(true)
      await expect
        .poll(() => push.calls.map((c) => c.message.kind))
        .toEqual(['problem'])
      expect(t.telegram.sent).toEqual([])
    } finally {
      release()
      expect(await delivery).toBe('done')
    }
    expect(t.telegram.sent).toHaveLength(1)
    expect(push.calls).toHaveLength(1)
  })
  test('an urgent guest report reaches the phone while the main job is busy, once across the retry and next sweep', async () => {
    await putStayTimes()
    await subscribe(first)
    // Keep this separate activity outside the current stay and ЕСТИ windows.
    const { id } = await insertStay({
      arrivalOn: '2027-01-27',
      departureOn: '2027-01-29',
    })
    await db.execute(sql`insert into guest_link(id,stay_id,token_hash,expires_at,first_opened_at)
      values (${newId()},${id},${'1'.repeat(64)},${at(900)},${at(3)})`)
    await raiseDirect(
      {
        kind: 'problem_report',
        stay: fakeStayRef(),
        reportId: newId(),
        category: 'door_access',
      },
      at(4),
    )
    const push = fakeOwnerPush()
    const t = testServices(at(5), deps(5, push))
    const lease = createJobLease(db)
    const holder = newId()
    const retries: Array<() => Promise<unknown>> = []
    expect(await lease.take(EVERY_5_MINUTES, holder, 600)).toBe(true)
    try {
      expect(
        await deliverAlertsNow(
          t.services,
          (work, delay) => {
            expect(delay).toBe(DELIVER_RETRY_MS)
            retries.push(work)
          },
          'problem_report',
        ),
      ).toBe('lease_held')
      expect(push.calls.map((c) => c.message)).toMatchObject([
        { kind: 'problem', urgent: true, count: 1 },
      ])
      expect(t.email.sent).toEqual([])
      expect(t.telegram.sent).toEqual([])
    } finally {
      await lease.release(EVERY_5_MINUTES, holder)
    }
    expect(retries).toHaveLength(1)
    expect(await retries[0]()).toBe('done')
    expect(t.email.sent).toHaveLength(1)
    expect(push.calls).toHaveLength(1)
    const sweep: Array<() => Promise<unknown>> = []
    expect(
      await runEvery5Minutes(t.services, (work) => sweep.push(work)),
    ).toMatchObject({ status: 'done' })
    expect(sweep).toHaveLength(1)
    await sweep[0]()
    expect(push.calls.map((c) => c.message.kind)).toEqual(['problem', 'opened'])
  })
  test('legacy inferred actors and a stale check-in reference cannot be reported as a guest submission', async () => {
    await subscribe(first)
    const push = fakeOwnerPush()
    for (const inferred of ['guest', 'owner'] as const) {
      const stay = await insertStay()
      await db.execute(sql`insert into check_in(id,stay_id,status,completed_by,completed_at)
        values (${newId()},${stay.id},'completed',${inferred},${at(4)})`)
      await recordAudit(db, {
        actor: inferred,
        action: 'check_in_completed',
        subjectType: 'stay',
        subjectId: stay.id,
        details: { guestCount: 1, houseRulesVersion: 3 },
      })
      // Even a verified action for a different check-in on the same stay is insufficient.
      await recordAudit(db, {
        actor: 'guest',
        action: 'check_in_completed',
        subjectType: 'stay',
        subjectId: stay.id,
        details: { guestCount: 1, checkInId: newId() },
      })
    }
    expect(await listGuestActivity(db, at(5), 7)).toEqual([])
    await deliverOwnerActivity(deps(5, push))
    expect(push.calls).toHaveLength(0)
  })
  test('only new first opens and completed guest submissions reach a phone that opted in to activity', async () => {
    const { id } = await insertStay()
    const old = await insertStay()
    const link = newId()
    const openedAt = at(4)
    await db.execute(sql`insert into guest_link (id,stay_id,token_hash,expires_at,first_opened_at)
      values (${link},${id},${'1'.repeat(64)},${at(900)},${openedAt}),
             (${newId()},${old.id},${'2'.repeat(64)},${at(900)},${at(0)})`)
    await subscribe(first)
    await subscribe(second, 'alerts')
    const push = fakeOwnerPush()
    await deliverOwnerActivity(deps(3, push))
    expect(push.calls).toHaveLength(0)
    await Promise.all([
      deliverOwnerActivity(deps(5, push)),
      deliverOwnerActivity(deps(5, push)),
    ])
    await db.execute(
      sql`update guest_link set last_opened_at=${at(6)} where id=${link}`,
    )
    await deliverOwnerActivity(deps(7, push))
    expect(push.calls).toHaveLength(1)
    expect(push.calls[0].message).toEqual({
      kind: 'opened',
      count: 1,
      badge: 0,
      urgent: false,
    })
    await completeWithAudit(id, 'guest', at(9))
    await completeWithAudit(old.id, 'owner', at(9))
    await raiseDirect(
      { kind: 'checkin_missing_arrival_day', stay: fakeStayRef() },
      at(9),
    )
    push.next.push('retry')
    await deliverOwnerActivity(deps(10, push))
    await Promise.all([
      deliverOwnerActivity(deps(11, push)),
      deliverOwnerPush(deps(11, push)),
    ])
    await deliverOwnerActivity(deps(12, push))
    await deliverOwnerPush(deps(12, push))
    expect(push.calls.map((c) => c.message.kind).sort()).toEqual([
      'arrival',
      'arrival',
      'completed',
      'completed',
      'opened',
    ])
    expect(
      push.calls
        .filter((c) => c.message.kind === 'completed')
        .every((c) => c.subscription.endpoint === first),
    ).toBe(true)
    expect((await listGuestActivity(db, at(12), 7)).map((e) => e.kind)).toEqual(
      ['completed', 'opened', 'opened'],
    )
    expect(await listGuestActivity(db, at(8 * 86400), 7)).toEqual([])
  })
  test('the actual schedule returns while a phone is held and the next tick can still run', async () => {
    await putStayTimes()
    await subscribe('https://web.push.apple.com/synthetic', 'alerts')
    await raiseDirect({ kind: 'sync_failing', source: 'pull' }, at(4))
    const transport = vi.fn(fakePushTransport)
    const push = createOwnerPush(transport)
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    let sending = 0
    const t = testServices(at(5), {
      ...deps(5),
      ownerPush: {
        ...push,
        send: async (request) => {
          sending++
          await hold
          return push.send(request)
        },
      },
    })
    const job = schedulesFor(() => t.services).find(
      (s) => s.name === 'every-5-minutes',
    )
    if (!job) throw Error('missing schedule')
    let finished = false
    const firstRun = job.run().then((result) => {
      finished = true
      return result
    })
    try {
      await expect.poll(() => sending).toBe(1)
      expect(finished).toBe(true)
      expect(await firstRun).toMatchObject({ status: 'done' })
      expect(await job.run()).toMatchObject({ status: 'done' })
      expect(t.ping.urls()).toEqual([PING_URL, PING_URL])
      expect(transport).not.toHaveBeenCalled()
    } finally {
      release()
      await firstRun
      await expect
        .poll(async () => (await deviceState()).lastPushedAt)
        .toBe(at(5).toISOString())
      await expect
        .poll(
          async () =>
            (
              await db.execute(
                sql`select 1 from job_lease where name='owner-alert-push'`,
              )
            ).rows,
        )
        .toHaveLength(0)
    }
    expect(sending).toBe(1)
    expect(transport).toHaveBeenCalledTimes(1)
    expect(new Headers(transport.mock.calls[0][1]?.headers).get('ttl')).toBe(
      '900',
    )
  })
  test('an in-flight alert cannot erase the baseline of a newer filter', async () => {
    await subscribe(first, 'urgent')
    const { id, version } = await deviceState()
    const push = fakeOwnerPush()
    await raiseDirect({ kind: 'code_unconfirmed', stay: fakeStayRef() }, at(3))
    const original = alertQuery.openAlertSignals
    let changed = false
    const query = vi
      .spyOn(alertQuery, 'openAlertSignals')
      .mockImplementationOnce(async (tx) => {
        const earlier = await original(tx)
        await raiseDirect(
          { kind: 'link_not_opened', stay: fakeStayRef() },
          at(4),
        )
        changed = (
          await changePushDevice(
            owner,
            { intent: 'edit', id, version, preference: 'all' },
            deps(5),
          )
        ).ok
        return earlier
      })
    try {
      await deliverOwnerPush(deps(6, push))
      expect(changed).toBe(true)
      expect(await original(db)).toHaveLength(2)
      expect(push.calls).toHaveLength(0)
      await deliverOwnerPush(deps(7, push))
      expect(push.calls.map((c) => c.message)).toMatchObject([
        { urgent: true, count: 1 },
      ])
      await raiseDirect({ kind: 'link_not_opened', stay: fakeStayRef() }, at(8))
      await deliverOwnerPush(deps(9, push))
      expect(push.calls.map((c) => c.message)).toMatchObject([
        { urgent: true, count: 1 },
        { urgent: false, count: 1 },
      ])
    } finally {
      query.mockRestore()
    }
  })
  test.each(['pair', 'edit'])(
    'a concurrent %s cannot deliver an alert already resolved at setup',
    async (intent) => {
      // The existing device keeps the sweep active, but wants no routine alerts.
      await subscribe(first, 'urgent')
      const { id, version } = await deviceState()
      const push = fakeOwnerPush()
      const old = await raiseDirect(
        { kind: 'link_not_opened', stay: fakeStayRef() },
        at(3),
      )
      const original = alertQuery.openAlertSignals
      let changed = false
      const query = vi
        .spyOn(alertQuery, 'openAlertSignals')
        .mockImplementationOnce(async (tx) => {
          const stale = await original(tx)
          await alertQuery.resolveAlertsByDedupeKey(db, old.dedupeKey, at(4))
          changed = (
            intent === 'pair'
              ? await subscribe(second)
              : await changePushDevice(
                  owner,
                  { intent: 'edit', id, version, preference: 'all' },
                  deps(5),
                )
          ).ok
          return stale
        })
      try {
        await deliverOwnerPush(deps(6, push))
        expect(changed).toBe(true)
        expect(await original(db)).toEqual([])
        await deliverOwnerPush(deps(7, push))
        expect(push.calls).toHaveLength(0)
        await raiseDirect(
          { kind: 'link_not_opened', stay: fakeStayRef() },
          at(8),
        )
        await deliverOwnerPush(deps(9, push))
        expect(push.calls.map((c) => c.subscription.endpoint)).toEqual([
          intent === 'pair' ? second : first,
        ])
      } finally {
        query.mockRestore()
      }
    },
  )
  test('removal before a new alert excludes the old recipient even if a send was starting', async () => {
    await subscribe(first)
    const { id } = await deviceState()
    const push = fakeOwnerPush()
    const original = alertQuery.openAlertSignals
    let removed = false
    const query = vi
      .spyOn(alertQuery, 'openAlertSignals')
      .mockImplementationOnce(async (tx) => {
        removed = await removePushDevice(owner, id, deps(3))
        await raiseDirect(
          { kind: 'code_unconfirmed', stay: fakeStayRef() },
          at(4),
        )
        return original(tx)
      })
    try {
      await deliverOwnerPush(deps(5, push))
      expect(removed).toBe(true)
      expect(await original(db)).toHaveLength(1)
      expect(push.calls).toHaveLength(0)
    } finally {
      query.mockRestore()
    }
  })
  test.each(['remove', 'mute'])(
    'an activity sweep rechecks the audience after a concurrent %s',
    async (action) => {
      await subscribe(first)
      await subscribe(second)
      const { id: stay } = await insertStay()
      const { id, version } = await deviceState()
      const push = fakeOwnerPush()
      const original = activityQuery.listGuestActivity
      let changed = false
      const query = vi
        .spyOn(activityQuery, 'listGuestActivity')
        .mockImplementationOnce(async (...args) => {
          changed =
            action === 'remove'
              ? await removePushDevice(owner, id, deps(3))
              : (
                  await changePushDevice(
                    owner,
                    { intent: 'edit', id, version, preference: 'alerts' },
                    deps(3),
                  )
                ).ok
          await completeWithAudit(stay, 'guest', at(4))
          return original(...args)
        })
      try {
        await deliverOwnerActivity(deps(5, push))
        expect(changed).toBe(true)
        expect(push.calls.map((c) => c.subscription.endpoint)).toEqual([second])
        expect(push.calls[0].message.kind).toBe('completed')
      } finally {
        query.mockRestore()
      }
    },
  )
  test('owner replacement retires all previous phones even at capacity', async () => {
    for (let i = 0; i < 8; i++) {
      expect((await subscribe(first + i)).ok).toBe(true)
    }
    expect(await subscribe(second)).toEqual({ ok: false, reason: 'limit' })
    const previous = await setup(2, first + '0')
    if (!previous.ok) throw Error('setup failed')
    const replacement = 'new-owner'
    await db.execute(sql`delete from auth_user where id=${owner}`)
    await db.execute(
      sql`insert into auth_user(id,name,email) values (${replacement},'New','next@example.test')`,
    )
    try {
      const push = fakeOwnerPush()
      await raiseDirect(
        { kind: 'code_unconfirmed', stay: fakeStayRef() },
        at(3),
      )
      await deliverOwnerPush(deps(4, push))
      expect(push.calls).toHaveLength(0)
      expect(await testPushDevice(owner, first + '0', deps(4, push))).toBe(
        'missing',
      )
      expect(await setup(4)).toEqual({ ok: false })
      const ready = await preparePush(replacement, first + '0', deps(4))
      expect(ready).toMatchObject({ ok: true, currentId: null, devices: [] })
      const pair = {
        intent: 'pair',
        subscription: pushSubscription(first + '0'),
        applicationKey: previous.publicKey,
        platform: 'iPhone',
        preference: 'all',
      } as const
      expect((await changePushDevice(owner, pair, deps(5))).ok).toBe(false)
      expect((await changePushDevice(replacement, pair, deps(5))).ok).toBe(true)
      await deliverOwnerPush(deps(6, push))
      expect(push.calls).toHaveLength(0)
      await raiseDirect(
        { kind: 'code_unconfirmed', stay: fakeStayRef() },
        at(7),
      )
      await deliverOwnerPush(deps(8, push))
      expect(push.calls).toHaveLength(1)
    } finally {
      await db.execute(sql`delete from auth_user where id=${replacement}`)
      await db.execute(
        sql`insert into auth_user(id,name,email) values (${owner},'Test','test-owner@example.test')`,
      )
    }
  })
  test.each([
    ['a domain change', 'https://new.example.test'],
    ['a same-domain restore or exposure', ADMIN_ORIGIN],
  ])(
    'the registry reset after %s retires old devices and keys',
    async (_reason, adminOrigin) => {
      await subscribe(first)
      const previous = await setup(2, first)
      if (!previous.ok) throw Error('setup failed')
      const push = fakeOwnerPush()
      const other = { ...deps(3, push), adminOrigin }
      if (adminOrigin !== ADMIN_ORIGIN) {
        expect(await preparePush(owner, null, other)).toEqual({ ok: false })
        expect(await testPushDevice(owner, first, other)).toBe('missing')
      }
      expect(await setup(3, first)).toEqual(previous)
      // The operator retires the old service and clears only this entry as in the runbook.
      await db.execute(
        sql`delete from integration_state where key='owner_push.registry' and value_enc is not null and value is null`,
      )
      const ready = await preparePush(owner, null, other)
      if (!ready.ok) throw Error('setup failed')
      expect(ready.devices).toEqual([])
      expect(ready.publicKey).not.toBe(previous.publicKey)
      expect(await testPushDevice(owner, first, other)).toBe('missing')
      const data = {
        intent: 'pair',
        subscription: pushSubscription(second),
        applicationKey: previous.publicKey,
        platform: 'iPhone',
        preference: 'all',
      } as const
      expect((await changePushDevice(owner, data, other)).ok).toBe(false)
      expect(
        (
          await changePushDevice(
            owner,
            { ...data, applicationKey: ready.publicKey },
            other,
          )
        ).ok,
      ).toBe(true)
      await raiseDirect(
        { kind: 'code_unconfirmed', stay: fakeStayRef() },
        at(4),
      )
      if (adminOrigin !== ADMIN_ORIGIN) {
        await deliverOwnerPush(deps(5, push))
        expect(push.calls).toHaveLength(0)
      }
      await deliverOwnerPush({ ...other, now: () => at(6) })
      expect(push.calls.map((c) => c.subscription.endpoint)).toEqual([second])
    },
  )
  test('saving a narrower filter preserves the retry both filters want', async () => {
    await subscribe(first)
    const push = fakeOwnerPush()
    await raiseDirect({ kind: 'code_unconfirmed', stay: fakeStayRef() }, at(3))
    push.next.push('retry')
    await deliverOwnerPush(deps(4, push))
    const { id, version } = await deviceState()
    const edit = { intent: 'edit', id, version, preference: 'alerts' } as const
    expect((await changePushDevice(owner, edit, deps(5))).ok).toBe(true)
    expect(await changePushDevice(owner, edit, deps(6))).toEqual({
      ok: false,
      reason: 'stale',
    })
    await deliverOwnerPush(deps(7, push))
    await deliverOwnerPush(deps(8, push))
    expect(push.calls).toHaveLength(2)
    expect(push.calls.every((c) => c.message.urgent)).toBe(true)
  })
  test.each([true, false])(
    'a removal wins over an edit, remove first %s',
    async (removeFirst) => {
      await subscribe(first)
      const { id, version } = await deviceState()
      const edit = {
        intent: 'edit',
        id,
        version,
        preference: 'urgent',
      } as const
      if (!removeFirst)
        expect((await changePushDevice(owner, edit, deps(4))).ok).toBe(true)
      expect(await removePushDevice(owner, id, deps(5))).toBe(true)
      expect(await changePushDevice(owner, edit, deps(6))).toEqual({
        ok: false,
        reason: 'stale',
      })
      expect(await setup(7, first)).toMatchObject({
        devices: [],
        currentId: null,
      })
      await subscribe(first)
      expect(await changePushDevice(owner, edit, deps(8))).toEqual({
        ok: false,
        reason: 'stale',
      })
      expect((await deviceState()).id).not.toBe(id)
    },
  )
  test('an edit during delivery preserves success but a new enrollment never inherits it', async () => {
    await subscribe(first)
    const { id, version } = await deviceState()
    const push = fakeOwnerPush()
    await raiseDirect({ kind: 'code_unconfirmed', stay: fakeStayRef() }, at(4))
    let changed = false
    await deliverOwnerPush({
      ...deps(5, push),
      ownerPush: {
        ...push,
        send: async () => {
          changed = (
            await changePushDevice(
              owner,
              { intent: 'edit', id, version, preference: 'alerts' },
              deps(6),
            )
          ).ok
          return 'sent'
        },
      },
    })
    expect(changed).toBe(true)
    await deliverOwnerPush(deps(7, push))
    expect(push.calls).toHaveLength(0)
    expect((await deviceState()).preference).toBe('alerts')
    await raiseDirect({ kind: 'code_unconfirmed', stay: fakeStayRef() }, at(8))
    await deliverOwnerPush({
      ...deps(9, push),
      ownerPush: {
        ...push,
        send: async () => {
          await removePushDevice(owner, id, deps(9))
          await subscribe(first)
          return 'gone'
        },
      },
    })
    const paired = await deviceState()
    expect(paired.id).not.toBe(id)
    expect(paired.lastPushedAt).toBeNull()
  })
  test('undoing a no-show cannot replay an already delivered first open', async () => {
    await subscribe(first)
    const push = fakeOwnerPush()
    const a = await insertStay()
    const b = await insertStay()
    await db.execute(sql`insert into guest_link(id,stay_id,token_hash,expires_at,first_opened_at)
      values (${newId()},${a.id},${'2'.repeat(64)},${at(900)},${at(3)}),
      (${newId()},${b.id},${'3'.repeat(64)},${at(900)},${at(6)})`)
    await deliverOwnerActivity(deps(4, push))
    expect(push.calls).toHaveLength(1)
    await db.execute(
      sql`update stay set no_show_at=${at(5)},no_show_by='owner' where id=${a.id}`,
    )
    await deliverOwnerActivity(deps(7, push))
    expect(push.calls).toHaveLength(2)
    await db.execute(
      sql`update stay set no_show_at=null,no_show_by=null where id=${a.id}`,
    )
    await deliverOwnerActivity(deps(8, push))
    expect(push.calls).toHaveLength(2)
  })
  test('an existing alert becoming urgent reaches an urgent-only phone once', async () => {
    const subject = { kind: 'revoke_unverified', stay: fakeStayRef() } as const
    const original = await raiseDirect(
      { ...subject, overlapsAnotherStay: false },
      at(0),
    )
    await subscribe(first, 'urgent')
    const push = fakeOwnerPush()
    await deliverOwnerPush(deps(3, push))
    expect(push.calls).toHaveLength(0)
    const changed = await raiseDirect(
      { ...subject, overlapsAnotherStay: true },
      at(4),
    )
    expect(changed.id).toBe(original.id)
    await deliverOwnerPush(deps(5, push))
    await deliverOwnerPush(deps(6, push))
    expect(push.calls).toHaveLength(1)
    expect(push.calls[0].message).toEqual({
      kind: 'alerts',
      count: 1,
      badge: 1,
      urgent: true,
    })
  })
  test('one stable key, encrypted storage, no raw endpoint or keys in public device lists or audit', async () => {
    const [a, b] = await Promise.all([setup(0), setup(0)])
    expect(a).toEqual(b)
    expect(a.ok).toBe(true)
    await subscribe(first)
    expect(await subscribe(first)).toMatchObject({ ok: false, reason: 'stale' })
    const view = await setup(3, first)
    if (!view.ok) throw Error('not ready')
    expect(view.devices).toHaveLength(1)
    expect(view.devices[0].id).toBe(view.currentId)
    const rows = await db.execute(
      sql`select * from integration_state where key='owner_push.registry'`,
    )
    expect(rows.rows).toHaveLength(1)
    expect(rows.rows[0].value).toBeNull()
    const audit = await db.execute(sql`select * from audit_log`)
    expect(audit.rows.length).toBeGreaterThan(0)
    const raw = JSON.stringify([view, rows.rows, audit.rows])
    expect(raw).not.toContain(first)
    expect(raw).not.toContain(pushSubscription(first).keys.auth)
    expect(raw).not.toContain('privateKey')
    expect(await preparePush('different-owner', first, deps(3))).toEqual({
      ok: false,
    })
    expect(
      await removePushDevice('different-owner', view.devices[0].id, deps(3)),
    ).toBe(false)
    expect(await removePushDevice(owner, view.devices[0].id, deps(3))).toBe(
      true,
    )
    expect(await setup(4, first)).toMatchObject({
      currentId: null,
      devices: [],
    })
  })
  test('offers new alerts only, once per device, without changing primary delivery', async () => {
    const stay = fakeStayRef()
    await raiseDirect({ kind: 'code_unconfirmed', stay }, at(0))
    await subscribe(first)
    await subscribe(second, 'urgent')
    const push = fakeOwnerPush()
    await deliverOwnerPush(deps(3, push))
    expect(push.calls).toHaveLength(0)
    await raiseDirect(
      {
        kind: 'esti_reminder',
        stay,
        guestsMissing: true,
        guestsNotSubmitted: 0,
      },
      at(4),
    )
    await deliverOwnerPush(deps(5, push))
    await deliverOwnerPush(deps(6, push))
    expect(push.calls).toHaveLength(1)
    expect(push.calls[0].message).toEqual({
      kind: 'esti',
      badge: 2,
      count: 1,
      urgent: false,
    })
    await raiseDirect({ kind: 'code_unconfirmed', stay: fakeStayRef() }, at(7))
    await deliverOwnerPush(deps(8, push))
    expect(push.calls).toHaveLength(3)
    const got = await db.execute(
      sql`select count(*)::int as n from alert where last_sent_at is not null or resolved_at is not null`,
    )
    expect(got.rows[0].n).toBe(0)
  })
  test('retries temporary failures, prunes expired subscriptions and confines tests to this device', async () => {
    await subscribe(first)
    await subscribe(second)
    const push = fakeOwnerPush()
    await raiseDirect({ kind: 'code_unconfirmed', stay: fakeStayRef() }, at(4))
    push.next.push('gone', 'retry')
    await deliverOwnerPush(deps(5, push))
    await deliverOwnerPush(deps(6, push))
    expect(push.calls).toHaveLength(3)
    const view = await setup(7, second)
    if (!view.ok) throw Error('not ready')
    expect(view.devices).toHaveLength(1)
    expect(await testPushDevice(owner, first, deps(8, push))).toBe('missing')
    expect(await testPushDevice(owner, second, deps(8, push))).toBe('sent')
    expect(push.calls.at(-1)?.message.kind).toBe('test')
    expect(push.calls.at(-1)?.subscription.endpoint).toBe(second)
  })
  test.each(['sent', 'retry', 'gone'] as const)(
    'a test result of %s is recorded even if the phone was replaced during the send',
    async (result) => {
      await subscribe(first)
      const original = await deviceState()
      let release!: () => void
      const blocked = new Promise<void>((resume) => {
        release = resume
      })
      const push = fakeOwnerPush()
      push.next.push(result)
      const pending = testPushDevice(owner, first, {
        ...deps(4),
        ownerPush: {
          ...push,
          send: async (request) => {
            const outcome = await push.send(request)
            await blocked
            return outcome
          },
        },
      })
      let replacement
      try {
        await expect.poll(() => push.calls.length).toBe(1)
        expect(await removePushDevice(owner, original.id, deps(5))).toBe(true)
        await subscribe(first, 'urgent')
        replacement = await deviceState()
        expect(replacement.id).not.toBe(original.id)
      } finally {
        release()
        expect(await pending).toBe(result)
      }
      expect(await deviceState()).toEqual(replacement)
      const rows = await db.execute(
        sql`select actor,details from audit_log where action='owner_push_test'`,
      )
      expect(rows.rows).toEqual([{ actor: 'owner', details: { result } }])
    },
  )
  test('a missed key or another environment never sends', async () => {
    await subscribe(first)
    await raiseDirect({ kind: 'code_unconfirmed', stay: fakeStayRef() }, at(4))
    const push = fakeOwnerPush()
    await deliverOwnerPush({
      ...deps(5, push),
      adminOrigin: 'https://staging.example.test',
    })
    expect(push.calls).toHaveLength(0)
    await db.execute(
      sql`update integration_state set value_enc='bad' where key='owner_push.registry'`,
    )
    expect(await setup(5)).toEqual({ ok: false })
    await deliverOwnerPush(deps(5, push))
    expect(push.calls).toHaveLength(0)
  })
})
