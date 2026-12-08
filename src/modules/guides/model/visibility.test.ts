// Which guides a guest sees (spec 3.5 and 4): published only; shared ones always, an apartment's only once the stay
// has that apartment; "before check-in" from the first visit, "after check-in" once check-in is done or released.
import { describe, expect, test } from 'vitest'
import { isGuideVisible } from './visibility'
import type { GuideRules, GuestGuideStage } from './visibility'

const A10 = '019b0000-0000-7000-8000-000000000a10'
const A11 = '019b0000-0000-7000-8000-000000000a11'

const guide = (over: Partial<GuideRules> = {}): GuideRules => ({
  status: 'published',
  apartmentId: null,
  visibility: 'before_check_in',
  ...over,
})
const stage = (over: Partial<GuestGuideStage> = {}): GuestGuideStage => ({
  apartmentId: A10,
  checkInDone: false,
  ...over,
})

describe('isGuideVisible', () => {
  test('a published shared before-check-in guide shows from the first visit', () => {
    expect(isGuideVisible(guide(), stage())).toBe(true)
  })

  test('a draft never shows', () => {
    expect(
      isGuideVisible(guide({ status: 'draft' }), stage({ checkInDone: true })),
    ).toBe(false)
  })

  test('an after-check-in guide waits for check-in, then shows', () => {
    const after = guide({ visibility: 'after_check_in' })
    expect(isGuideVisible(after, stage())).toBe(false)
    expect(isGuideVisible(after, stage({ checkInDone: true }))).toBe(true)
  })

  test('an apartment guide shows only to a stay in that apartment', () => {
    const a10Guide = guide({ apartmentId: A10 })
    expect(isGuideVisible(a10Guide, stage({ apartmentId: A10 }))).toBe(true)
    expect(isGuideVisible(a10Guide, stage({ apartmentId: A11 }))).toBe(false)
    expect(isGuideVisible(a10Guide, stage({ apartmentId: null }))).toBe(false)
  })

  test('a stay still waiting for its apartment sees the shared guides', () => {
    expect(isGuideVisible(guide(), stage({ apartmentId: null }))).toBe(true)
    expect(
      isGuideVisible(
        guide({ visibility: 'after_check_in' }),
        stage({ apartmentId: null, checkInDone: true }),
      ),
    ).toBe(true)
  })
})
