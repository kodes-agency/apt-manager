import { describe, expect, test } from 'vitest'
import type { Alert } from '#/modules/alerts/index.server'
import { attemptNumber, buttonOrigin } from './deliver-alerts'

const CREATED = new Date('2027-01-10T08:00:00Z')
const alertAt = (createdAt: Date): Alert => ({
  id: '019b0000-0000-7000-8000-000000000001',
  kind: 'times_not_set',
  severity: 'urgent',
  repeats: 1,
  dedupeKey: 'times_not_set:settings:stay_times',
  subject: null,
  title: 't',
  body: 'b',
  telegramSentAt: null,
  emailSentAt: null,
  lastSentAt: null,
  deliveryError: null,
  acknowledgedAt: null,
  resolvedAt: null,
  createdAt,
  updatedAt: createdAt,
})
const minutesAfter = (m: number): Date =>
  new Date(CREATED.getTime() + m * 60_000)

describe('buttonOrigin', () => {
  test.each([
    ['https://admin.example.test', 'https://admin.example.test'],
    ['http://localhost:3000', undefined],
    ['not a url', undefined],
    ['', undefined],
  ])('%s → %s', (origin, expected) => {
    expect(buttonOrigin(origin)).toBe(expected)
  })
})

describe('attemptNumber', () => {
  test('is 1 at creation and grows with each minute, so every 5-minute run has its own key', () => {
    const alert = alertAt(CREATED)
    expect(attemptNumber(alert, CREATED)).toBe(1)
    expect(attemptNumber(alert, minutesAfter(4.9))).toBe(5)
    expect(attemptNumber(alert, minutesAfter(5))).toBe(6)
    expect(attemptNumber(alert, minutesAfter(10))).toBe(11)
  })

  test('never goes below 1 when the clock is behind the row', () => {
    expect(attemptNumber(alertAt(minutesAfter(3)), CREATED)).toBe(1)
  })
})
