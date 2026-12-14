// The admin link in an alert: built from the origin, a closed list of admin pages and row ids; a stored link is
// accepted again only when it has exactly that shape (no query, no fragment, no percent-encoding, no token).
import { describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import { adminUrlOf, isAdminUrl } from './admin-link'
import type { AlertSubject } from './alert-subject'

const ORIGIN = 'https://app.example.com'
const ROW = newId()
const TOKEN = 'k7Qx2-AbC_9fGh1JkLmNoPqRsTuVwXyZ0123456789a'

describe('adminUrlOf', () => {
  test('points a stay subject at the stay page by row id', () => {
    const subject: AlertSubject = {
      kind: 'link_not_opened',
      stay: {
        id: ROW,
        beds24BookingId: 1,
        apartmentCode: null,
        arrivalOn: '2026-12-20',
        departureOn: '2026-12-21',
      },
    }
    expect(adminUrlOf(subject, ORIGIN)).toBe(`${ORIGIN}/admin/stays/${ROW}`)
  })

  test('points a problem report at the problems page (the report id stays out of the link)', () => {
    const subject: AlertSubject = {
      kind: 'problem_report',
      reportId: newId(),
      category: 'water',
      stay: {
        id: ROW,
        beds24BookingId: 1,
        apartmentCode: 'A10',
        arrivalOn: '2026-12-20',
        departureOn: '2026-12-21',
      },
    }
    const url = adminUrlOf(subject, ORIGIN)
    expect(url).toBe(`${ORIGIN}/admin/problems`)
    expect(isAdminUrl(url, ORIGIN)).toBe(true)
  })

  test('points a settings problem at the settings page', () => {
    expect(adminUrlOf({ kind: 'times_not_set' }, ORIGIN)).toBe(
      `${ORIGIN}/admin/settings`,
    )
  })

  test('points a missing access point at the settings page and a missing link at the stay', () => {
    const stay = {
      id: '019b0000-0000-7000-8000-000000000001',
      beds24BookingId: 12345678,
      apartmentCode: 'A10',
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-12',
    }
    expect(adminUrlOf({ kind: 'no_access_point', stay }, ORIGIN)).toBe(
      `${ORIGIN}/admin/settings`,
    )
    expect(adminUrlOf({ kind: 'link_missing', stay }, ORIGIN)).toBe(
      `${ORIGIN}/admin/stays/${stay.id}`,
    )
  })

  test('points a device or job alert at the alerts page', () => {
    expect(adminUrlOf({ kind: 'sync_failing', source: 'pull' }, ORIGIN)).toBe(
      `${ORIGIN}/admin/alerts`,
    )
    expect(
      adminUrlOf(
        {
          kind: 'booking_ignored',
          bookingId: 5,
          roomId: null,
          reason: 'owner_block',
        },
        ORIGIN,
      ),
    ).toBe(`${ORIGIN}/admin/alerts`)
  })

  test('every url it builds passes isAdminUrl', () => {
    const urls = [
      adminUrlOf({ kind: 'times_not_set' }, ORIGIN),
      adminUrlOf({ kind: 'unknown_room', roomId: 5 }, ORIGIN),
      adminUrlOf(
        {
          kind: 'booking_ignored',
          bookingId: 5,
          roomId: null,
          reason: 'owner_block',
        },
        ORIGIN,
      ),
      `${ORIGIN}/admin/stays/${ROW}`,
    ]
    for (const url of urls) expect(isAdminUrl(url, ORIGIN), url).toBe(true)
  })
})

describe('isAdminUrl', () => {
  test.each([
    ['the admin home', `${ORIGIN}/admin`],
    ['the alerts page', `${ORIGIN}/admin/alerts`],
    ['the settings page', `${ORIGIN}/admin/settings`],
    ['a stay page', `${ORIGIN}/admin/stays/${ROW}`],
  ])('accepts %s', (_label, url) => {
    expect(isAdminUrl(url, ORIGIN)).toBe(true)
  })

  test.each([
    ['a query with a name', `${ORIGIN}/admin/stays/${ROW}?guest=Ivanov`],
    ['a query with a token', `${ORIGIN}/admin?t=${TOKEN}`],
    ['an empty query', `${ORIGIN}/admin?`],
    ['a fragment with a token', `${ORIGIN}/admin#${TOKEN}`],
    ['an empty fragment', `${ORIGIN}/admin#`],
    ['a token as a path segment', `${ORIGIN}/admin/${TOKEN}`],
    ['a token as the stay id', `${ORIGIN}/admin/stays/${TOKEN}`],
    [
      'an encoded dot-dot to a guest page',
      `${ORIGIN}/admin/%2e%2e/%73/${TOKEN}`,
    ],
    ['an encoded letter', `${ORIGIN}/admin/%61lerts`],
    ['a plain dot-dot', `${ORIGIN}/admin/../s/${TOKEN}`],
    ['a guest page', `${ORIGIN}/admin/s/${TOKEN}`],
    ['a trailing slash', `${ORIGIN}/admin/`],
    ['an unknown admin page', `${ORIGIN}/admin/anything`],
    ['a longer stay path', `${ORIGIN}/admin/stays/${ROW}/more`],
    ['a path outside /admin', `${ORIGIN}/stays/${ROW}`],
    ['a path that only starts like /admin', `${ORIGIN}/administrator`],
    ['another origin', `https://evil.example.org/admin`],
    ['a look-alike origin', `https://app.example.com.evil.org/admin`],
    ['user info before the host', `https://u:p@app.example.com/admin`],
    ['http on an https origin', 'http://app.example.com/admin'],
    ['a backslash path', `${ORIGIN}/admin\\..\\s\\x`],
    ['a trailing right-to-left mark', `${ORIGIN}/admin‮`],
    ['a trailing NUL byte', `${ORIGIN}/admin\u0000`],
    ['a tab inside', `${ORIGIN}/ad\tmin`],
    ['a trailing space', `${ORIGIN}/admin `],
    ['an empty string', ''],
    ['plain text', 'PIN 493817'],
    ['a javascript link', 'javascript:alert(1)'],
  ])('refuses %s', (_label, url) => {
    expect(isAdminUrl(url, ORIGIN)).toBe(false)
  })

  test('refuses everything when the origin is not a bare origin', () => {
    expect(isAdminUrl(`${ORIGIN}/admin`, `${ORIGIN}/`)).toBe(false)
    expect(isAdminUrl('/admin', '')).toBe(false)
  })
})
