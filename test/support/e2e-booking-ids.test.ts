import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { BOOKING_ID_RANGE, BOOKING_ID_START } from './e2e-booking-ids'

const E2E_DIR = join(import.meta.dirname, '..', 'e2e')

describe('the e2e booking id ranges', () => {
  test('do not overlap, so two files never write the same booking id', () => {
    const starts = Object.values(BOOKING_ID_START).sort((a, b) => a - b)

    for (let i = 1; i < starts.length; i += 1) {
      expect((starts[i] ?? 0) - (starts[i - 1] ?? 0)).toBeGreaterThanOrEqual(
        BOOKING_ID_RANGE,
      )
    }
  })

  test('are the only source of booking ids in the e2e files', () => {
    const literal = /\bbookingId\w*\s*=\s*\d/i
    const files = readdirSync(E2E_DIR).filter((name) =>
      name.endsWith('.e2e.test.ts'),
    )

    const offenders = files.filter((name) =>
      literal.test(readFileSync(join(E2E_DIR, name), 'utf8')),
    )

    expect(files.length).toBeGreaterThan(0)
    expect(offenders).toEqual([])
  })
})
