import { describe, expect, test } from 'vitest'
import { missingSetupLines } from './missing-setup'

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
