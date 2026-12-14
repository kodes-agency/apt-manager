// The daily purge against a real Postgres (architecture 7.6, data-model.md Retention): stays past retention lose
// identities, lead name, row hashes and house-rules evidence but keep their counts; cancelled stays go early only
// when nothing reached ЕСТИ; the other steps delete old rows; a failing step does not stop the rest; a second run
// changes nothing; no personal value is logged.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { listAudit } from '#/modules/audit/index.server'
import {
  A10_ID,
  BG_LEAD,
  DE_ADULT,
  NOW,
  auditRows,
  captureLogs,
  checkInRow,
  cipher,
  daysAfter,
  db,
  guestRows,
  insertRegistration,
  insertStay,
  personalValuesIn,
  rawRows,
  resetTables,
  stayRow,
} from './check-in-flows.test-support'
import { waitForLockWaiter } from '../../test/support/advisory-waiters'
import { purgeExpired } from './purge-expired'
import type { PurgeExpiredDeps, PurgeStepReport } from './purge-expired'
import {
  acceptCheckInHouseRules,
  confirmCheckInGuest,
  saveGuestDraft,
  submitCheckIn,
} from './submit-check-in'

const RETENTION = { idDays: 732, cancelledGraceDays: 7, problemDays: 90 }
/** 2027-01-12 (default check-out) + 732 days (2028 is a leap year), noon Sofia. */
const AFTER_RETENTION = new Date('2029-01-13T10:00:00Z')
const BEFORE_RETENTION = new Date('2029-01-09T10:00:00Z')

const depsAt = (now: Date): PurgeExpiredDeps => ({
  db,
  cipher,
  now: () => now,
  retention: RETENTION,
})
const checkInDeps = { db, cipher, now: () => NOW, currentHouseRulesVersion: 3 }

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

function step(
  reports: readonly PurgeStepReport[],
  name: PurgeStepReport['step'],
): PurgeStepReport | undefined {
  return reports.find((r) => r.step === name)
}

/** A completed check-in: lead confirmed, a companion left as a draft. Returns [leadId, draftId]. */
async function checkedIn(stayId: string): Promise<readonly [string, string]> {
  const lead = await saveGuestDraft(
    { stayId, isLead: true, entryMethod: 'typed', identity: BG_LEAD },
    checkInDeps,
  )
  if (!lead.ok) throw new Error('seed failed')
  await confirmCheckInGuest(
    { stayId, guestId: lead.value.guest.id, identity: BG_LEAD },
    checkInDeps,
  )
  const draft = await saveGuestDraft(
    { stayId, entryMethod: 'typed', identity: DE_ADULT },
    checkInDeps,
  )
  if (!draft.ok) throw new Error('seed failed')
  await acceptCheckInHouseRules({ stayId, version: 3 }, checkInDeps)
  await submitCheckIn({ stayId }, checkInDeps)
  await db.execute(sql`truncate audit_log`)
  return [lead.value.guest.id, draft.value.guest.id]
}

describe('stay personal data', () => {
  test('after retention: identities, lead name, row hash and house rules are cleared; counts and statuses stay', async () => {
    const stayId = await insertStay()
    const [leadId] = await checkedIn(stayId)
    const registrationId = await insertRegistration(stayId, leadId, 'submitted')

    const result = await purgeExpired(depsAt(AFTER_RETENTION))

    expect(step(result.steps, 'stay_personal_data')).toEqual({
      step: 'stay_personal_data',
      status: 'done',
      counts: {
        staysPurged: 1,
        guestsPurged: 2,
        rowHashesCleared: 1,
        houseRulesCleared: 1,
        failedStays: 0,
      },
    })
    const guests = await guestRows(stayId)
    expect(
      guests.map((g) => ({
        identity: g.identity_enc,
        purged: g.purged_at !== null,
        status: g.status,
        group: g.citizenship_group,
        lead: g.is_lead,
      })),
    ).toEqual([
      {
        identity: null,
        purged: true,
        status: 'confirmed',
        group: 'bg',
        lead: true,
      },
      {
        identity: null,
        purged: true,
        status: 'draft',
        group: 'eea_ch',
        lead: false,
      },
    ])
    expect(await stayRow(stayId)).toMatchObject({
      lead_name_enc: null,
      status: 'confirmed',
      num_adult: 2,
    })
    expect((await stayRow(stayId))?.purged_at).not.toBeNull()
    expect(
      await rawRows(
        sql`select status, row_hash from registration where id = ${registrationId}`,
      ),
    ).toEqual([{ status: 'submitted', row_hash: null }])
    expect(await checkInRow(stayId)).toMatchObject({
      status: 'completed',
      house_rules_version: null,
      house_rules_accepted_at: null,
    })
    expect(await auditRows()).toEqual([
      {
        actor: 'system',
        action: 'guest_data_erased',
        subjectType: 'stay',
        subjectId: stayId,
        details: { scope: 'retention', guestCount: 2 },
      },
    ])
  })

  test('the owner note of a released access and the OTA reference are cleared too', async () => {
    const stayId = await insertStay()
    await checkedIn(stayId)
    await db.execute(
      sql`update check_in set released_note = 'Guest phoned from Munich' where stay_id = ${stayId}`,
    )
    await db.execute(
      sql`update stay set ota_reference = 'HMABC12345' where id = ${stayId}`,
    )

    await purgeExpired(depsAt(AFTER_RETENTION))

    expect((await checkInRow(stayId))?.released_note).toBeNull()
    expect((await stayRow(stayId))?.ota_reference).toBeNull()
  })

  test('an OTA reference written again after the purge is cleared on the next run', async () => {
    const stayId = await insertStay()
    await purgeExpired(depsAt(AFTER_RETENTION))
    await db.execute(
      sql`update stay set ota_reference = 'HMABC12345' where id = ${stayId}`,
    )

    await purgeExpired(depsAt(daysAfter(AFTER_RETENTION, 1)))

    expect((await stayRow(stayId))?.ota_reference).toBeNull()
  })

  test('one unreadable lead name does not stop the purge: the other stays go and the bad value is cleared', async () => {
    const bad = await insertStay()
    const good = await insertStay()
    await db.execute(
      sql`update stay set lead_name_enc = 'v1:garbage' where id = ${bad}`,
    )

    const result = await purgeExpired(depsAt(AFTER_RETENTION))

    expect(step(result.steps, 'stay_personal_data')).toMatchObject({
      status: 'done',
      counts: { staysPurged: 2, failedStays: 0 },
    })
    expect((await stayRow(bad))?.lead_name_enc).toBeNull()
    expect((await stayRow(bad))?.purged_at).not.toBeNull()
    expect((await stayRow(good))?.purged_at).not.toBeNull()
  })

  test('an already purged stay that still holds an unreadable value is cleaned on the next run', async () => {
    const stayId = await insertStay()
    await purgeExpired(depsAt(AFTER_RETENTION))
    await db.execute(
      sql`update stay set lead_name_enc = 'v1:garbage' where id = ${stayId}`,
    )

    await purgeExpired(depsAt(daysAfter(AFTER_RETENTION, 1)))

    expect((await stayRow(stayId))?.lead_name_enc).toBeNull()
  })

  test('before retention ends nothing is touched', async () => {
    const stayId = await insertStay()
    await checkedIn(stayId)
    const before = await guestRows(stayId)

    const result = await purgeExpired(depsAt(BEFORE_RETENTION))

    expect(step(result.steps, 'stay_personal_data')?.counts).toMatchObject({
      staysPurged: 0,
    })
    expect(await guestRows(stayId)).toEqual(before)
    expect((await stayRow(stayId))?.lead_name_enc).not.toBeNull()
  })

  test('a cancelled stay goes after the grace period only when nothing reached ЕСТИ', async () => {
    const cancelledAt = new Date('2027-01-02T10:00:00Z')
    const unreported = await insertStay({ status: 'cancelled', cancelledAt })
    const reported = await insertStay({ status: 'cancelled', cancelledAt })
    const pendingOnly = await insertStay({ status: 'cancelled', cancelledAt })
    const [, unreportedDraft] = await checkedInCancelled(unreported)
    const [reportedLead] = await checkedInCancelled(reported)
    const [pendingLead] = await checkedInCancelled(pendingOnly)
    await insertRegistration(reported, reportedLead, 'exported')
    await insertRegistration(pendingOnly, pendingLead, 'pending')

    const early = await purgeExpired(depsAt(daysAfter(cancelledAt, 6)))
    const afterGrace = await purgeExpired(depsAt(daysAfter(cancelledAt, 7)))

    expect(step(early.steps, 'stay_personal_data')?.counts.staysPurged).toBe(0)
    expect(
      step(afterGrace.steps, 'stay_personal_data')?.counts.staysPurged,
    ).toBe(2)
    expect((await stayRow(unreported))?.purged_at).not.toBeNull()
    expect((await stayRow(pendingOnly))?.purged_at).not.toBeNull()
    expect((await stayRow(reported))?.purged_at).toBeNull()
    expect((await guestRows(reported))[0]?.identity_enc).not.toBeNull()
    expect(
      (await guestRows(unreported)).find((g) => g.id === unreportedDraft)
        ?.identity_enc,
    ).toBeNull()

    const atRetention = await purgeExpired(depsAt(AFTER_RETENTION))
    expect(
      step(atRetention.steps, 'stay_personal_data')?.counts.staysPurged,
    ).toBe(1)
    expect((await stayRow(reported))?.purged_at).not.toBeNull()
  })

  test('a stay reinstated after the listing but before its turn keeps its data and gets no audit row', async () => {
    const cancelledAt = new Date('2027-01-02T10:00:00Z')
    const stayId = await insertStay({ status: 'cancelled', cancelledAt })
    const [leadId] = await checkedInCancelled(stayId)
    // A Beds24 reinstatement that commits while the purge is between its listing and this stay's transaction.
    const racing = dbWithHookBeforeFirstTransaction(async () => {
      await db.execute(
        sql`update stay set status = 'confirmed' where id = ${stayId}`,
      )
    })

    const result = await purgeExpired({
      ...depsAt(daysAfter(cancelledAt, 7)),
      db: racing,
    })

    expect(step(result.steps, 'stay_personal_data')?.counts).toMatchObject({
      staysPurged: 0,
      failedStays: 0,
    })
    expect((await stayRow(stayId))?.purged_at).toBeNull()
    expect((await stayRow(stayId))?.lead_name_enc).not.toBeNull()
    expect(
      (await guestRows(stayId)).find((g) => g.id === leadId)?.identity_enc,
    ).not.toBeNull()
    expect(
      (await auditRows()).filter((r) => r.action === 'guest_data_erased'),
    ).toEqual([])
  })

  test('a no-show cleared while the purge is judging the stay keeps its data', async () => {
    const noShowAt = new Date('2027-01-11T10:00:00Z')
    const stayId = await insertStay()
    const [leadId] = await checkedIn(stayId)
    await db.execute(
      sql`update stay set no_show_at = ${noShowAt.toISOString()}, no_show_by = 'owner' where id = ${stayId}`,
    )
    // A write has cleared the no-show but not committed yet: it holds the stay row and took no check-in lock. (The
    // owner's "Undo did not arrive" and a Beds24 clear do take it now; this stands for any stay write that does not.)
    let commitClear = (): void => undefined
    const clearCommitted = new Promise<void>((resolve) => {
      commitClear = resolve
    })
    let clearWritten = (): void => undefined
    const written = new Promise<void>((resolve) => {
      clearWritten = resolve
    })
    const clearing = db.transaction(async (tx) => {
      await tx.execute(
        sql`update stay set no_show_at = null, no_show_by = null where id = ${stayId}`,
      )
      clearWritten()
      await clearCommitted
    })
    await written

    const purging = purgeExpired(depsAt(daysAfter(noShowAt, 7)))
    await waitForLockWaiter(db, 'the stay row')
    commitClear()
    await clearing
    const result = await purging

    expect(step(result.steps, 'stay_personal_data')?.counts).toMatchObject({
      staysPurged: 0,
      failedStays: 0,
    })
    expect((await stayRow(stayId))?.purged_at).toBeNull()
    expect((await stayRow(stayId))?.lead_name_enc).not.toBeNull()
    expect(
      (await guestRows(stayId)).find((g) => g.id === leadId)?.identity_enc,
    ).not.toBeNull()
  })

  // The ЕСТИ plan voids a row (locking it) and inserts its replacement, whose key on the stay row only needs a key-share
  // lock. The purge locks the stay row without blocking that, so neither is aborted, and the replacement, inserted
  // after the purge's row-hash statement began, is cleared once every stay is done.
  test('a registration plan that voids a row and inserts its replacement meanwhile: both finish, no row hash is left', async () => {
    const stayId = await insertStay()
    const [leadId] = await checkedIn(stayId)
    const regId = await insertRegistration(stayId, leadId, 'pending')
    let insertNow = (): void => undefined
    const mayInsert = new Promise<void>((resolve) => {
      insertNow = resolve
    })
    let voided = (): void => undefined
    const isVoided = new Promise<void>((resolve) => {
      voided = resolve
    })
    const planning = db.transaction(async (tx) => {
      await tx.execute(
        sql`update registration set status = 'void', void_reason = 'values_changed' where id = ${regId}`,
      )
      voided()
      await mayInsert
      await tx.execute(sql`
        insert into registration (id, stay_id, guest_id, apartment_id, place_uin, register_uin, action, status, row_hash)
        values (gen_random_uuid()::text, ${stayId}, ${leadId}, ${A10_ID}, '123456', gen_random_uuid()::text, 'NEW', 'pending', ${'h'.repeat(64)})`)
    })
    await isVoided

    const purging = purgeExpired(depsAt(AFTER_RETENTION))
    await waitForLockWaiter(db, 'the voided registration row')
    insertNow()
    await planning
    const result = await purging

    expect(step(result.steps, 'stay_personal_data')).toMatchObject({
      status: 'done',
      counts: { staysPurged: 1, failedStays: 0 },
    })
    expect(
      (
        await db.execute(
          sql`select count(*)::int as n from registration where stay_id = ${stayId} and row_hash is not null`,
        )
      ).rows,
    ).toEqual([{ n: 0 }])
  })

  test('a second run is a no-op: same state, zero counts, no second audit row', async () => {
    const stayId = await insertStay()
    const [leadId] = await checkedIn(stayId)
    await insertRegistration(stayId, leadId, 'submitted')
    await purgeExpired(depsAt(AFTER_RETENTION))
    const state = [
      await guestRows(stayId),
      await stayRow(stayId),
      await checkInRow(stayId),
    ]

    let again: Awaited<ReturnType<typeof purgeExpired>> | undefined
    const logs = await captureLogs(async () => {
      again = await purgeExpired(depsAt(daysAfter(AFTER_RETENTION, 1)))
    })

    expect(step(again?.steps ?? [], 'stay_personal_data')?.counts).toEqual({
      staysPurged: 0,
      guestsPurged: 0,
      rowHashesCleared: 0,
      houseRulesCleared: 0,
      failedStays: 0,
    })
    expect([
      await guestRows(stayId),
      await stayRow(stayId),
      await checkInRow(stayId),
    ]).toEqual(state)
    // No second audit row: the stay is not purged again. (The test clock is years ahead of the database clock, so
    // the audit step of this run may delete the first run's row; the log is the witness instead.)
    expect(logs).not.toContain('stay_purged')
    expect(again?.failedSteps).toBe(0)
  })
})

/** The database, with `hook` run once just before the first transaction opens (a change committed by someone else). */
function dbWithHookBeforeFirstTransaction(
  hook: () => Promise<void>,
): typeof db {
  let fired = false
  return new Proxy(db, {
    get(target, prop) {
      if (prop === 'transaction') {
        return async (...args: Parameters<typeof db.transaction>) => {
          if (!fired) {
            fired = true
            await hook()
          }
          return target.transaction(...args)
        }
      }
      const value: unknown = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/** Seeds a check-in on a cancelled stay by flipping it to confirmed for the guest steps and back. */
async function checkedInCancelled(
  stayId: string,
): Promise<readonly [string, string]> {
  await db.execute(
    sql`update stay set status = 'confirmed' where id = ${stayId}`,
  )
  const ids = await checkedIn(stayId)
  await db.execute(
    sql`update stay set status = 'cancelled' where id = ${stayId}`,
  )
  return ids
}

describe('the other steps', () => {
  test('old links, Beds24 events, resolved alerts and audit rows go; recent ones stay', async () => {
    const now = new Date('2029-06-01T01:30:00Z')
    const stayId = await insertStay()
    await db.execute(sql`
      insert into guest_link (id, stay_id, token_hash, expires_at, revoked_at, revoke_reason) values
        ('l-old', ${stayId}, ${'a'.repeat(64)}, ${daysAfter(now, -31).toISOString()}, now(), 'rotated'),
        ('l-new', ${stayId}, ${'b'.repeat(64)}, ${daysAfter(now, -29).toISOString()}, null, null)`)
    await db.execute(sql`
      insert into beds24_event (id, booking_id, modified_at, source, received_at, outcome) values
        ('e-old', 1, now(), 'pull', ${daysAfter(now, -31).toISOString()}, 'applied'),
        ('e-new', 2, now(), 'pull', ${daysAfter(now, -29).toISOString()}, 'applied')`)
    await db.execute(sql`truncate beds24_webhook_event`)
    await db.execute(sql`
      insert into beds24_webhook_event (booking_id, room_id, received_at, field_names) values
        (1, 10, ${daysAfter(now, -31).toISOString()}, '{}'),
        (2, 10, ${daysAfter(now, -29).toISOString()}, '{}')`)
    await db.execute(sql`
      insert into alert (id, kind, severity, dedupe_key, title, body, resolved_at) values
        ('a-old', 'job_stale', 'normal', 'k1', 't', 'b', ${daysAfter(now, -91).toISOString()}),
        ('a-new', 'job_stale', 'normal', 'k2', 't', 'b', ${daysAfter(now, -89).toISOString()}),
        ('a-open', 'job_stale', 'normal', 'k3', 't', 'b', null)`)
    await db.execute(sql`
      insert into audit_log (id, at, actor, action, subject_type, subject_id, details) values
        ('01a00000-0000-7000-8000-0000000000a1', ${daysAfter(now, -731).toISOString()}, 'owner', 'stay_marked_no_show', 'stay', ${stayId}, '{}'),
        ('01a00000-0000-7000-8000-0000000000a2', ${daysAfter(now, -729).toISOString()}, 'owner', 'stay_marked_no_show', 'stay', ${stayId}, '{}')`)
    await db.execute(sql`
      insert into access_point (id, name, kind, method) values ('ap-1', 'Door', 'apartment_door', 'provider_code')`)
    await db.execute(sql`
      insert into access_grant (id, stay_id, access_point_id, apartment_id, provider_key_name, pin_enc, starts_at, ends_at, status) values
        ('g-old', ${stayId}, 'ap-1', (select id from apartment order by code limit 1), 'k-old', 'v1.old', ${daysAfter(now, -10).toISOString()}, ${daysAfter(now, -8).toISOString()}, 'expired'),
        ('g-new', ${stayId}, 'ap-1', (select id from apartment order by code limit 1), 'k-new', 'v1.new', ${daysAfter(now, -8).toISOString()}, ${daysAfter(now, -6).toISOString()}, 'expired')`)

    const result = await purgeExpired(depsAt(now))

    expect(result.steps.map((s) => [s.step, s.status, s.counts])).toEqual([
      ['audit_log', 'done', { deleted: 1 }],
      ['stay_personal_data', 'done', expect.any(Object)],
      ['guest_links', 'done', { deleted: 1 }],
      ['beds24_events', 'done', { deleted: 1 }],
      ['webhook_summaries', 'done', { deleted: 1 }],
      ['resolved_alerts', 'done', { deleted: 1 }],
      ['problem_reports', 'done', { cleared: 0 }],
      ['access_pins', 'done', { cleared: 1 }],
    ])
    expect(
      await rawRows(sql`select id, pin_enc from access_grant order by id`),
    ).toEqual([
      { id: 'g-new', pin_enc: 'v1.new' },
      { id: 'g-old', pin_enc: null },
    ])
    expect(await rawRows(sql`select id from guest_link order by id`)).toEqual([
      { id: 'l-new' },
    ])
    expect(await rawRows(sql`select id from beds24_event order by id`)).toEqual(
      [{ id: 'e-new' }],
    )
    expect(
      await rawRows(
        sql`select booking_id from beds24_webhook_event order by booking_id`,
      ),
    ).toEqual([{ booking_id: 2 }])
    expect(await rawRows(sql`select id from alert order by id`)).toEqual([
      { id: 'a-new' },
      { id: 'a-open' },
    ])
    expect(
      (await listAudit(db, { limit: 10 }))
        .filter((r) => r.action === 'stay_marked_no_show')
        .map((r) => r.id),
    ).toEqual(['01a00000-0000-7000-8000-0000000000a2'])
    expect(result.failedSteps).toBe(0)
  })

  test('one failing step does not stop the others, and is reported', async () => {
    await insertStay()
    // A stay write that fails makes that stay, and so the stay step, fail.
    await db.execute(sql`
      create or replace function refuse_stay_update() returns trigger language plpgsql as
      $$ begin raise exception 'stay update refused for the test'; end $$`)
    await db.execute(
      sql`create trigger refuse_stay_update before update on stay for each row execute function refuse_stay_update()`,
    )
    await db.execute(sql`
      insert into beds24_event (id, booking_id, modified_at, source, received_at, outcome)
      values ('e-old', 1, now(), 'pull', '2020-01-01T00:00:00Z', 'applied')`)

    let result: Awaited<ReturnType<typeof purgeExpired>> | undefined
    let logs: string
    try {
      logs = await captureLogs(async () => {
        result = await purgeExpired(depsAt(AFTER_RETENTION))
      })
    } finally {
      await db.execute(sql`drop trigger refuse_stay_update on stay`)
      await db.execute(sql`drop function refuse_stay_update()`)
    }

    expect(step(result?.steps ?? [], 'stay_personal_data')?.status).toBe(
      'failed',
    )
    expect(step(result?.steps ?? [], 'beds24_events')).toEqual({
      step: 'beds24_events',
      status: 'done',
      counts: { deleted: 1 },
    })
    expect(result?.failedSteps).toBe(1)
    expect(logs).toContain('purge_step_failed')
  })
})

test('no personal value reaches stdout or stderr during a purge', async () => {
  const stayId = await insertStay()
  await checkedIn(stayId)
  const cancelled = await insertStay({ status: 'cancelled', cancelledAt: NOW })
  await checkedInCancelled(cancelled)

  const logs = await captureLogs(async () => {
    await purgeExpired(depsAt(AFTER_RETENTION))
  })

  expect(logs).toContain('purge_expired_done')
  expect(personalValuesIn(logs)).toEqual([])
})

describe('problem reports (retention.problem_days)', () => {
  async function insertReport(stayId: string): Promise<string> {
    const id = crypto.randomUUID()
    await db.execute(sql`
      insert into problem_report (id, stay_id, client_id, category, message, status, owner_note)
      values (${id}, ${stayId}, ${crypto.randomUUID()}, 'water', 'Tap drips', 'resolved', 'Washer replaced')`)
    return id
  }
  const reportRow = async (id: string) =>
    (
      await rawRows(
        sql`select message, owner_note, purged_at is not null as purged, category, status from problem_report where id = ${id}`,
      )
    ).at(0)

  test('the text and note go on check-out day + 90 (Sofia), not the day before; the row stays', async () => {
    // Check-out 2027-01-12 + 90 days = 2027-04-12.
    const stayId = await insertStay()
    const id = await insertReport(stayId)

    const before = await purgeExpired(depsAt(new Date('2027-04-11T12:00:00Z')))
    expect(step(before.steps, 'problem_reports')?.counts).toEqual({
      cleared: 0,
    })
    expect((await reportRow(id))?.message).toBe('Tap drips')

    // 2027-04-11 22:30 UTC is already 2027-04-12 in Sofia.
    const due = await purgeExpired(depsAt(new Date('2027-04-11T22:30:00Z')))
    expect(step(due.steps, 'problem_reports')).toEqual({
      step: 'problem_reports',
      status: 'done',
      counts: { cleared: 1 },
    })
    expect(await reportRow(id)).toEqual({
      message: null,
      owner_note: null,
      purged: true,
      category: 'water',
      status: 'resolved',
    })
    const again = await purgeExpired(depsAt(new Date('2027-04-13T12:00:00Z')))
    expect(step(again.steps, 'problem_reports')?.counts).toEqual({ cleared: 0 })
  })

  test('follows the setting: a shorter retention clears earlier', async () => {
    const stayId = await insertStay()
    const id = await insertReport(stayId)
    await purgeExpired({
      ...depsAt(new Date('2027-01-20T12:00:00Z')),
      retention: { ...RETENTION, problemDays: 7 },
    })
    expect((await reportRow(id))?.purged).toBe(true)
  })
})
