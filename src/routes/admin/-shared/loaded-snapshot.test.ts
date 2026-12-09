import { describe, expect, test } from 'vitest'
import { nextLoaded } from './loaded-snapshot'
import type { SnapshotRules } from './loaded-snapshot'

interface Load {
  readonly version: string
  readonly text: string
}

const rules: SnapshotRules<Load> = {
  versionOf: (load) => load.version,
  isSameContent: (a, b) => a.text === b.text,
}

const filled: Load = { version: 'v1', text: 'First.' }

describe('nextLoaded', () => {
  test('keeps what the inputs were filled from when another tab saved newer text and the page reloaded', () => {
    const newer = { version: 'v2', text: 'Saved elsewhere.' }

    expect(nextLoaded(filled, newer, rules)).toBe(filled)
  })

  test('takes a newer version that fills the inputs the same, such as another save that left them as they were', () => {
    const same = { version: 'v2', text: 'First.' }

    expect(nextLoaded(filled, same, rules)).toBe(same)
  })

  test("takes the stored content of the version this form's own save recorded", () => {
    const recorded = { version: 'v2', text: 'First.' }
    const reloaded = { version: 'v2', text: 'Typed here.' }

    expect(nextLoaded(recorded, reloaded, rules)).toBe(reloaded)
  })

  test("keeps the version this form's own save recorded until the reload brings it", () => {
    const recorded = { version: 'v2', text: 'First.' }
    const before = { version: 'v1', text: 'First.' }

    expect(nextLoaded(recorded, before, rules)).toBe(recorded)
  })

  test('keeps the recorded version when another tab saved after this form did, so the next save is refused', () => {
    const recorded = { version: 'v2', text: 'First.' }
    const later = { version: 'v3', text: 'Saved elsewhere after.' }

    expect(nextLoaded(recorded, later, rules)).toBe(recorded)
  })

  test('keeps the same object for the same version and content, so a re-render stores nothing', () => {
    const again = { version: 'v1', text: 'First.' }

    expect(nextLoaded(filled, again, rules)).toBe(filled)
  })
})
