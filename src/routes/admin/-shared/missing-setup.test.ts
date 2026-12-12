import { describe, expect, test } from 'vitest'
import { missingSetupLines, needsRailway, pausedLines } from './missing-setup'

describe('missingSetupLines', () => {
  test('is empty when nothing is missing', () => {
    expect(missingSetupLines([])).toEqual([])
  })

  test('has one line per item, in order, each naming the variable to set', () => {
    const lines = missingSetupLines(['healthcheck', 'beds24'])
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('HEALTHCHECK_PING_URL')
    expect(lines[1]).toContain('BEDS24_REFRESH_TOKEN')
  })

  test('names the cut-over setting when it is not set', () => {
    expect(missingSetupLines(['link_cutover'])).toEqual([
      expect.stringContaining(
        'Guest-link cut-over date (links.cutover_on) not set',
      ),
    ])
  })
})

test('missing ЕСТИ fields name the apartment and point to Settings without a redeploy', () => {
  const items = [
    { kind: 'esti_price', apartmentCode: 'A10' },
    { kind: 'esti_place', apartmentCode: 'A11' },
  ] as const
  expect(needsRailway(items)).toBe(false)
  expect(missingSetupLines(items)).toEqual([
    'Set the ЕСТИ average night price for A10 in Settings.',
    'Set the ЕСТИ place ID for A11 in Settings.',
  ])
})

describe('missing house rules', () => {
  test('warn that guests finish check-in without accepting any, and say where to write them', () => {
    expect(missingSetupLines(['house_rules'])).toEqual([
      'No house rules are saved: guests finish check-in without accepting any. Write them under Settings, House rules.',
    ])
  })

  test('only a missing variable asks for Railway; settings alone do not', () => {
    expect(needsRailway(['house_rules', 'link_cutover'])).toBe(false)
    expect(needsRailway(['house_rules', 'healthcheck'])).toBe(true)
    expect(needsRailway([])).toBe(false)
  })
})

describe('pausedLines', () => {
  test('is empty when nothing is paused', () => {
    expect(pausedLines([])).toEqual([])
  })

  test('shows the words the server gave each pause, in its order', () => {
    expect(
      pausedLines([
        { pause: 'guest_messages', words: 'Chat paused.' },
        { pause: 'door_codes', words: 'Door codes paused.' },
      ]),
    ).toEqual(['Chat paused.', 'Door codes paused.'])
  })
})
