// The `sync_failing` alert carries its cause: the vendor error kind of a Beds24 pull, a SwitchBot credential refusal,
// or stored guest names that cannot be decrypted. A refused credential gets plain "renew the token" words and its
// own key, so an alert that opened for a network blip does not hide it.
import { describe, expect, test } from 'vitest'
import { buildAlert, dedupeKeyOf } from './build-alert'
import { invalidSubjectReason } from './validate-subject'

const CONTEXT = {
  now: new Date('2027-01-10T08:00:00Z'),
  adminOrigin: 'https://admin.example.test',
  linkFailureUrgentHours: 72,
}

function built(subject: Parameters<typeof buildAlert>[0]) {
  const result = buildAlert(subject, CONTEXT)
  if (!result.ok) throw new Error(result.error.reason)
  return result.value
}

describe('sync_failing with a cause', () => {
  test('a Beds24 pull names the vendor error kind', () => {
    const alert = built({
      kind: 'sync_failing',
      source: 'pull',
      reason: 'rate_limited',
    })
    expect(alert.body).toMatch(/Cause: Beds24 is limiting the calls/)
    expect(alert.severity).toBe('urgent')
  })

  test('a refused Beds24 token is urgent, says to renew the token, and has its own key', () => {
    const alert = built({
      kind: 'sync_failing',
      source: 'pull',
      reason: 'unauthorized',
    })
    expect(alert.severity).toBe('urgent')
    expect(alert.title).toMatch(/Beds24 token refused/)
    expect(alert.body).toMatch(/Renew the token/)
    expect(alert.body).toMatch(/BEDS24_REFRESH_TOKEN/)
    expect(alert.dedupeKey).not.toBe(
      dedupeKeyOf({ kind: 'sync_failing', source: 'pull' }),
    )
    expect(
      dedupeKeyOf({ kind: 'sync_failing', source: 'pull', reason: 'network' }),
    ).toBe(dedupeKeyOf({ kind: 'sync_failing', source: 'pull' }))
  })

  test('a refused SwitchBot token is urgent and says to renew it, mentioning the daily call limit', () => {
    const alert = built({
      kind: 'sync_failing',
      source: 'switchbot',
      reason: 'unauthorized',
    })
    expect(alert.severity).toBe('urgent')
    expect(alert.title).toMatch(/SwitchBot token refused/)
    expect(alert.body).toMatch(/Renew the token/)
    expect(alert.body).toMatch(/SWITCHBOT_TOKEN/)
    expect(alert.body).toMatch(/calls/)
    expect(alert.subjectId).toBe('switchbot:credentials')
  })

  test('unreadable guest names point at the data key, never at Beds24', () => {
    const alert = built({ kind: 'sync_failing', source: 'data_key' })
    expect(alert.title).toBe('Guest names cannot be read')
    expect(alert.body).toMatch(/DATA_KEY_V1/)
    expect(alert.body).not.toMatch(/Beds24/)
    expect(alert.subjectId).toBe('data_key:lead_names')
  })

  test('a reason outside the closed list is refused', () => {
    expect(
      invalidSubjectReason({
        kind: 'sync_failing',
        source: 'pull',
        reason: 'Ivan Petrov' as never,
      }),
    ).toBe('reason is not one of the known values')
  })
})
