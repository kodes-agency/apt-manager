import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { BOOKING_ID_RANGE, BOOKING_ID_START } from './e2e-booking-ids'

const TEST_DIR = join(import.meta.dirname, '..')
const E2E_DIR = join(TEST_DIR, 'e2e')

/** The e2e files, and every test support file under test/ (they seed the rows the e2e files share). */
function filesToScan(): string[] {
  const e2e = readdirSync(E2E_DIR)
    .filter((name) => name.endsWith('.e2e.test.ts'))
    .map((name) => join(E2E_DIR, name))
  const support = readdirSync(TEST_DIR, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.test-support.ts'))
    .map((name) => join(TEST_DIR, name))
  return [...e2e, ...support]
}

/**
 * The booking id literals in a source: `bookingId... = <n>` (but a counter that starts at 0 is an offset, not an id)
 * and `beds24BookingId: <n>`. An alert's stay reference names its apartment by code (`apartmentCode`) and is not a
 * stay row, so its made-up booking id cannot collide with one.
 */
function literalBookingIds(source: string): string[] {
  const assigned = [...source.matchAll(/\bbookingId\w*\s*=\s*(?!0\b)\d/gi)]
  const inObjects = [
    ...source.matchAll(/\bbeds24BookingId\s*:\s*\d[^}]*/g),
  ].filter((match) => !/\bapartmentCode\s*:/.test(match[0]))
  return [...assigned, ...inObjects].map((match) => match[0])
}

describe('the e2e booking id ranges', () => {
  test('do not overlap, so two files never write the same booking id', () => {
    const starts = Object.values(BOOKING_ID_START).sort((a, b) => a - b)

    for (let i = 1; i < starts.length; i += 1) {
      expect((starts[i] ?? 0) - (starts[i - 1] ?? 0)).toBeGreaterThanOrEqual(
        BOOKING_ID_RANGE,
      )
    }
  })

  test('are the only source of booking ids in the e2e files and the test support files', () => {
    const files = filesToScan()

    const offenders = files.filter(
      (file) => literalBookingIds(readFileSync(file, 'utf8')).length > 0,
    )

    expect(files.some((file) => file.endsWith('.e2e.test.ts'))).toBe(true)
    expect(files.some((file) => file.endsWith('.test-support.ts'))).toBe(true)
    expect(offenders).toEqual([])
  })

  test.each([
    ['an assignment', 'const bookingId = 81000001'],
    ['an inserted row', 'insertStay(db, { beds24BookingId: 81_000_001 })'],
  ])('the scan finds a literal in %s', (_, source) => {
    expect(literalBookingIds(source)).not.toEqual([])
  })

  test.each([
    ['a counter that starts at zero', 'let bookingId = 0'],
    ['a range start', 'beds24BookingId: BOOKING_ID_START.adminOps + 1'],
    [
      "an alert's stay reference (not a row)",
      "stay: { id, beds24BookingId: 82_000_001, apartmentCode: 'A10' }",
    ],
  ])('the scan passes %s', (_, source) => {
    expect(literalBookingIds(source)).toEqual([])
  })
})
