// The alerts page's data against a real Postgres: ordering, the 30-day resolved list, links from the subject, the
// link line left off the body, and acknowledge (mode 1 only gets the button).
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { resolveAlertsByDedupeKey } from '#/modules/alerts/index.server'
import { db } from '#/flows/access-flows.test-support'
import {
  fakeStayRef,
  raiseDirect,
  resetAlertTables,
} from '#/flows/alert-flows.test-support'
import { testServices } from '#/flows/scheduled/jobs.test-support'
import {
  acknowledgeFromAdmin,
  alertLinkPath,
  loadAlertsView,
  resolveFromAdmin,
} from './alerts-work'

const NOW = new Date('2027-02-20T12:00:00Z')
const daysAgo = (days: number): Date =>
  new Date(NOW.getTime() - days * 86_400_000)

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

describe('loadAlertsView', () => {
  test('after a domain move the owner sees only the local link for both open and resolved alerts', async () => {
    const previousAdminOrigin = 'https://previous.example.test'
    const stay = fakeStayRef()
    await raiseDirect(
      { kind: 'link_not_opened', stay },
      NOW,
      previousAdminOrigin,
    )
    const recent = await raiseDirect(
      { kind: 'times_not_set' },
      daysAgo(2),
      previousAdminOrigin,
    )
    await resolveAlertsByDedupeKey(db, recent.dedupeKey, daysAgo(1))

    const view = await loadAlertsView(
      { ...testServices(NOW).services, previousAdminOrigin },
      NOW,
    )
    expect(view.open[0].linkPath).toBe(`/admin/stays/${stay.id}`)
    expect(view.resolved[0].linkPath).toBe('/admin/settings')
    for (const item of [...view.open, ...view.resolved]) {
      expect(item.body).not.toContain('https://')
      expect(item.body.length).toBeGreaterThan(0)
    }
  })

  test('an urgent alert stays visible when 200 newer routine alerts fill the inbox', async () => {
    const first = await raiseDirect({ kind: 'times_not_set' }, daysAgo(2))
    for (let i = 0; i < 200; i++) {
      await raiseDirect(
        { kind: 'link_not_opened', stay: fakeStayRef() },
        new Date(NOW.getTime() + i),
      )
    }
    const view = await loadAlertsView(testServices(NOW).services, NOW)
    expect(view.open).toHaveLength(200)
    expect(view.open[0].id).toBe(first.id)
    expect(view.open[0].severity).toBe('urgent')
  })
  test('a new routine alert remains accessible behind 200 urgent ones, including after a resolution', async () => {
    for (let i = 0; i < 200; i++) {
      await raiseDirect(
        { kind: 'code_unconfirmed', stay: fakeStayRef() },
        daysAgo(1),
      )
    }
    const newest = await raiseDirect(
      { kind: 'link_not_opened', stay: fakeStayRef() },
      NOW,
    )
    const services = testServices(NOW).services
    const first = await loadAlertsView(services, NOW)
    expect(first).toMatchObject({ page: 1, pages: 2, total: 201 })
    expect(first.open).toHaveLength(200)
    expect(first.open.every((a) => a.severity === 'urgent')).toBe(true)
    const second = await loadAlertsView(services, NOW, 2)
    expect(second.open).toMatchObject([{ id: newest.id, severity: 'normal' }])
    expect((await loadAlertsView(services, NOW, 999)).page).toBe(2)
    await resolveAlertsByDedupeKey(db, newest.dedupeKey, NOW)
    const back = await loadAlertsView(services, NOW, 2)
    expect(back).toMatchObject({ page: 1, pages: 1, total: 200 })
    expect(back.open.map((a) => a.id)).toEqual(first.open.map((a) => a.id))
  })

  test('lists urgent alerts first, then normal ones, newest first inside each', async () => {
    await raiseDirect(
      { kind: 'job_stale', job: 'daily-checks', minutesSinceSuccess: 1500 },
      daysAgo(3),
    )
    await raiseDirect({ kind: 'times_not_set' }, daysAgo(2))
    await raiseDirect(
      { kind: 'job_stale', job: 'purge-expired', minutesSinceSuccess: 1500 },
      daysAgo(1),
    )

    const view = await loadAlertsView(testServices(NOW).services, NOW)

    expect(view.open.map((a) => [a.severity, a.kind])).toEqual([
      ['urgent', 'times_not_set'],
      ['normal', 'job_stale'],
      ['normal', 'job_stale'],
    ])
    expect(view.open[1]?.title).toContain('purge-expired')
  })

  test('shows alerts resolved within 30 days and not older ones', async () => {
    const recent = await raiseDirect(
      { kind: 'sync_failing', source: 'pull' },
      daysAgo(40),
    )
    const old = await raiseDirect(
      { kind: 'sync_failing', source: 'token' },
      daysAgo(45),
    )
    await resolveAlertsByDedupeKey(db, recent.dedupeKey, daysAgo(10))
    await resolveAlertsByDedupeKey(db, old.dedupeKey, daysAgo(31))

    const view = await loadAlertsView(testServices(NOW).services, NOW)

    expect(view.open).toEqual([])
    expect(view.resolved.map((a) => a.id)).toEqual([recent.id])
  })

  test('leaves the URL line off the body and links by subject', async () => {
    const stay = fakeStayRef()
    await raiseDirect({ kind: 'code_unconfirmed', stay }, NOW)

    const [item] = (await loadAlertsView(testServices(NOW).services, NOW)).open

    expect(item.body).not.toContain('https://')
    expect(item.body.split('\n')).toHaveLength(1)
    expect(item.linkPath).toBe(`/admin/stays/${stay.id}`)
  })

  test('only an alert that repeats until acknowledged gets the button', async () => {
    await raiseDirect({ kind: 'code_unconfirmed', stay: fakeStayRef() }, NOW)
    await raiseDirect({ kind: 'sync_failing', source: 'pull' }, NOW)
    await raiseDirect(
      {
        kind: 'held_code',
        stay: fakeStayRef(),
        overlapsAnotherStay: true,
      },
      NOW,
    )

    const { open } = await loadAlertsView(testServices(NOW).services, NOW)

    const by = (kind: string) => open.find((a) => a.kind === kind)
    expect(by('code_unconfirmed')?.canAcknowledge).toBe(true)
    expect(by('sync_failing')?.canAcknowledge).toBe(false)
    expect(by('held_code')).toMatchObject({
      canAcknowledge: false,
      repeatsUntilResolved: true,
    })
  })
})

describe('acknowledgeFromAdmin', () => {
  test('acknowledges once, then the button is gone; an unknown id is not found', async () => {
    const alert = await raiseDirect(
      { kind: 'code_not_working', stay: fakeStayRef() },
      NOW,
    )
    const { services } = testServices(NOW)

    expect(await acknowledgeFromAdmin(services, alert.id)).toBe('acknowledged')
    expect(await acknowledgeFromAdmin(services, 'nope')).toBe('not_found')

    const [item] = (await loadAlertsView(services, NOW)).open
    expect(item.canAcknowledge).toBe(false)
    expect(item.acknowledgedAt).toBe(NOW.toISOString())
  })
})

describe('alertLinkPath', () => {
  test('points settings kinds at settings and gives jobs no link', () => {
    expect(alertLinkPath({ kind: 'times_not_set', subject: null })).toBe(
      '/admin/settings',
    )
    expect(
      alertLinkPath({
        kind: 'job_stale',
        subject: { type: 'job', id: 'every-5-minutes' },
      }),
    ).toBeNull()
  })
})

describe('resolve', () => {
  test('an event alert offers Resolve; one a check owns says it clears by itself', async () => {
    await raiseDirect({ kind: 'code_not_working', stay: fakeStayRef() }, NOW)
    await raiseDirect({ kind: 'code_failed', stay: fakeStayRef() }, NOW)

    const { open } = await loadAlertsView(testServices(NOW).services, NOW)

    const by = (kind: string) => open.find((a) => a.kind === kind)
    expect(by('code_not_working')?.canResolve).toBe(true)
    expect(by('code_failed')?.canResolve).toBe(false)
  })

  test('resolving moves the alert to the resolved list; a second press or a check-owned alert is refused', async () => {
    const event = await raiseDirect(
      { kind: 'code_not_working', stay: fakeStayRef() },
      NOW,
    )
    const owned = await raiseDirect(
      { kind: 'code_failed', stay: fakeStayRef() },
      NOW,
    )
    const { services } = testServices(NOW)

    expect(await resolveFromAdmin(services, event.id)).toBe('resolved')
    expect(await resolveFromAdmin(services, event.id)).toBe('not_found')
    expect(await resolveFromAdmin(services, owned.id)).toBe('source_owned')

    const view = await loadAlertsView(services, NOW)
    expect(view.open.map((a) => a.id)).toEqual([owned.id])
    expect(view.resolved.map((a) => a.id)).toEqual([event.id])
    expect(view.resolved[0]?.canResolve).toBe(false)
  })
})
