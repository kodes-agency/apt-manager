import { sql } from 'drizzle-orm'
import type { PushChoice } from '#/modules/owner-push'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import {
  fakeOwnerPush,
  pushSubscription,
} from '#/integrations/fakes/owner-push'
import { cipher, db, insertStay } from './access-flows.test-support'
import { newId } from '#/shared/ids'
import { listGuestActivity } from './list-upcoming-stays'
import {
  ADMIN_ORIGIN,
  fakeStayRef,
  raiseDirect,
  resetAlertTables,
} from './alert-flows.test-support'
import {
  preparePush,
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
    await db.execute(sql`insert into check_in(id,stay_id,status,completed_by,completed_at)
      values (${newId()},${id},'completed','guest',${at(9)}),(${newId()},${old.id},'completed','owner',${at(9)})`)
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
  test('a previous owner cannot receive new alerts', async () => {
    const ready = await setup(1)
    if (!ready.ok) throw Error('setup failed')
    const saved = await changePushDevice(
      'previous-owner',
      {
        subscription: pushSubscription(first),
        applicationKey: ready.publicKey,
        platform: 'iPhone',
        preference: 'all',
      },
      deps(2),
    )
    expect(saved.ok).toBe(true)
    const push = fakeOwnerPush()
    await raiseDirect({ kind: 'code_unconfirmed', stay: fakeStayRef() }, at(3))
    await deliverOwnerPush(deps(4, push))
    expect(push.calls).toHaveLength(0)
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
    await subscribe(first)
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
    expect(await preparePush('different-owner', first, deps(3))).toMatchObject({
      currentId: null,
      devices: [],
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
