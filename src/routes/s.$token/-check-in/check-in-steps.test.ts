import { describe, expect, test } from 'vitest'
import { STEP_IDS, progressOf, stepFromSearch } from './check-in-steps'
import type { StepProgress } from './check-in-steps'

const nothingDone: StepProgress = {
  isLeadConfirmed: false,
  areRulesDone: false,
}
const leadOnly: StepProgress = { isLeadConfirmed: true, areRulesDone: false }
const leadAndRules: StepProgress = {
  isLeadConfirmed: true,
  areRulesDone: true,
}
const index = (id: (typeof STEP_IDS)[number]) => STEP_IDS.indexOf(id)

describe('stepFromSearch', () => {
  test('with no step in the address: the card first, then the other guests once the lead guest is saved', () => {
    expect(stepFromSearch(undefined, nothingDone)).toBe(index('you'))
    expect(stepFromSearch(undefined, leadOnly)).toBe(index('guests'))
  })

  test('the asked step opens when what comes before it is done', () => {
    for (const id of STEP_IDS)
      expect(stepFromSearch(id, leadAndRules)).toBe(index(id))
  })

  test('no later step opens before the lead guest is saved', () => {
    for (const id of STEP_IDS)
      expect(stepFromSearch(id, nothingDone)).toBe(index('you'))
  })

  test('past the house rules only once they are accepted', () => {
    expect(stepFromSearch('rules', leadOnly)).toBe(index('rules'))
    expect(stepFromSearch('privacy', leadOnly)).toBe(index('rules'))
    expect(stepFromSearch('review', leadOnly)).toBe(index('rules'))
    expect(stepFromSearch('guests', leadOnly)).toBe(index('guests'))
  })
})

describe('progressOf', () => {
  const form = (over: {
    readonly lead?: 'draft' | 'confirmed' | 'purged' | null
    readonly accepted?: number | null
    readonly rulesVersion?: number | null
  }) =>
    ({
      checkIn: {
        guests:
          over.lead === null || over.lead === undefined
            ? []
            : [
                {
                  isLead: true,
                  status: over.lead === 'confirmed' ? 'confirmed' : 'draft',
                  purged: over.lead === 'purged',
                },
              ],
        houseRulesAcceptedVersion: over.accepted ?? null,
      },
      houseRules:
        over.rulesVersion === null || over.rulesVersion === undefined
          ? null
          : { version: over.rulesVersion },
    }) as never

  test('the lead guest counts once saved, not as a draft or erased', () => {
    expect(progressOf(form({ lead: 'confirmed' })).isLeadConfirmed).toBe(true)
    expect(progressOf(form({ lead: 'draft' })).isLeadConfirmed).toBe(false)
    expect(progressOf(form({ lead: 'purged' })).isLeadConfirmed).toBe(false)
    expect(progressOf(form({ lead: null })).isLeadConfirmed).toBe(false)
  })

  test('rules are done when there are none or this version is accepted', () => {
    expect(progressOf(form({ rulesVersion: null })).areRulesDone).toBe(true)
    expect(
      progressOf(form({ rulesVersion: 4, accepted: 4 })).areRulesDone,
    ).toBe(true)
    expect(
      progressOf(form({ rulesVersion: 5, accepted: 4 })).areRulesDone,
    ).toBe(false)
    expect(progressOf(form({ rulesVersion: 4 })).areRulesDone).toBe(false)
  })
})
