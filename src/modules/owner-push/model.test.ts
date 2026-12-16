import { describe, expect, test } from 'vitest'
import {
  allowedEndpoint,
  notificationFor,
  preferenceBaseline,
  rememberActivity,
  signalKey,
  activityKey,
  activityNotice,
} from './index'

describe('owner notification destinations', () => {
  test.each([
    'https://web.push.apple.com/Qm9va2luZw',
    'https://fcm.googleapis.com/fcm/send/one:two',
    'https://updates.push.services.mozilla.com/wpush/v2/one-two',
  ])('accepts a browser-issued URL on %s', (endpoint) =>
    expect(allowedEndpoint(endpoint)).toBe(true),
  )
  test.each([
    'http://web.push.apple.com/a',
    'https://web.push.apple.com/',
    'https://web.push.apple.com:444/a',
    'https://web.push.apple.com.attacker.test/a',
    'https://user@web.push.apple.com/a',
    'https://web.push.apple.com/a#f',
    'https://127.0.0.1/a',
    'https://fcm.googleapis.com/other',
    'https://web.push.apple.com/../test',
    'https://local.test/a',
    'not a URL',
  ])('rejects %s', (endpoint) => expect(allowedEndpoint(endpoint)).toBe(false))
})
describe('owner notification scope', () => {
  const ordinary = {
    kind: 'esti_reminder',
    severity: 'normal',
    id: 'normal1',
  } as const
  const urgent = {
    ...ordinary,
    id: 'urgent1',
    kind: 'code_unconfirmed',
    severity: 'urgent',
  } as const
  const report = { ...urgent, id: 'report1', kind: 'problem_report' } as const
  test('a filter edit skips newly included backlog but preserves outstanding retries', () => {
    const changed = preferenceBaseline(
      [ordinary, urgent, report],
      { preference: 'urgent', seen: [signalKey(report)] },
      'all',
    )
    expect(changed).toEqual([signalKey(ordinary), signalKey(report)])
    expect(
      notificationFor([ordinary, urgent, report], 'all', changed),
    ).toMatchObject({ urgent: true, count: 1 })
    expect(
      preferenceBaseline(
        [ordinary, urgent],
        { preference: 'all', seen: [] },
        'reports',
      ),
    ).toEqual([signalKey(ordinary), signalKey(urgent)])
  })
  test('the delivery history merges and deduplicates entries within the 24-hour retry window', () => {
    const old = 'id/opened/2026-03-08T19:59:59.999Z'
    const edge = 'id/opened/2026-03-08T20:00:00.000Z'
    const next = 'id/completed/2026-03-09T19:00:00.000Z'
    expect(
      rememberActivity(
        [old, edge],
        [edge, next],
        new Date('2026-03-09T20:00:00Z'),
      ),
    ).toEqual([edge, next])
  })
  test('arrival-day urgency survives a simultaneous routine reminder', () => {
    const due = { ...urgent, kind: 'checkin_missing_arrival_day' }
    expect(notificationFor([ordinary, due], 'all', [])).toEqual({
      kind: 'arrival',
      urgent: true,
      count: 2,
      badge: 2,
    })
    expect(notificationFor([due], 'urgent', [])?.kind).toBe('arrival')
    expect(notificationFor([due], 'reports', [])).toBeNull()
  })
  test('grouped guest activity respects the pairing time and never includes the stay id', () => {
    const opened = {
      kind: 'opened',
      stayId: 'sample-id',
      at: '2027-01-08T10:00:00.000Z',
    } as const
    const completed = {
      ...opened,
      kind: 'completed',
      at: '2027-01-08T10:04:00.000Z',
    } as const
    const device = {
      preference: 'all',
      activityFrom: '2027-01-08T09:00:00.000Z',
      activitySeen: [],
    } as const
    expect(activityNotice([opened, completed], device, 1)).toEqual({
      kind: 'activity',
      count: 2,
      badge: 1,
      urgent: false,
    })
    expect(
      activityNotice(
        [opened, completed],
        { ...device, activitySeen: [activityKey(opened)] },
        1,
      )?.kind,
    ).toBe('completed')
    expect(
      activityNotice([opened], { ...device, activityFrom: completed.at }, 0),
    ).toBeNull()
    expect(
      activityNotice([completed], { ...device, preference: 'urgent' }, 0),
    ).toBeNull()
  })
  test('respects per-device preferences and sends only counts and categories', () => {
    expect(notificationFor([ordinary], 'all', [])).toEqual({
      kind: 'esti',
      count: 1,
      badge: 1,
      urgent: false,
    })
    expect(notificationFor([ordinary, urgent], 'reports', [])).toBeNull()
    expect(notificationFor([report, urgent], 'reports', [])?.kind).toBe(
      'problem',
    )
    expect(notificationFor([report], 'urgent', [])?.kind).toBe('problem')
    expect(notificationFor([report, urgent, ordinary], 'urgent', [])).toEqual({
      kind: 'alerts',
      count: 2,
      badge: 3,
      urgent: true,
    })
    expect(notificationFor([report, urgent, ordinary], 'all', [])).toEqual({
      kind: 'alerts',
      count: 3,
      badge: 3,
      urgent: true,
    })
  })
  test('a reminder that has already been covered never generates a repeat push', () => {
    expect(notificationFor([urgent], 'all', [signalKey(urgent)])).toBeNull()
    expect(
      notificationFor([urgent, ordinary], 'all', [signalKey(urgent)]),
    ).toMatchObject({ kind: 'esti', count: 1, badge: 2 })
  })
})
