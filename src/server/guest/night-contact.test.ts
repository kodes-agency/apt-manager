import { describe, expect, test } from 'vitest'
import type {
  GuestAccessItem,
  GuestAccessPage,
} from '#/flows/load-guest-access'
import { nightContactFor } from './night-contact'

const PHONE = '+359 888 123 456'

function item(over: Partial<GuestAccessItem>): GuestAccessItem {
  return {
    accessPointId: 'p1',
    name: 'Apartment door',
    label: null,
    isFallback: false,
    instructions: null,
    code: { kind: 'after_check_in' },
    codeChanged: false,
    guide: null,
    ...over,
  }
}

function page(over: Partial<GuestAccessPage>): GuestAccessPage {
  return {
    kind: 'access',
    items: [item({})],
    fallback: null,
    canReportCodeNotWorking: false,
    reportWindow: null,
    isCheckedIn: false,
    isAfterCheckOut: false,
    accessUntil: new Date('2027-01-02T10:00:00Z'),
    window: null,
    ...over,
  }
}

describe('the night contact on the access page', () => {
  test('shows from the arrival day before check-in, with no door code on the page', () => {
    expect(nightContactFor(page({}), true, PHONE)).toBe(PHONE)
  })

  test('shows from the arrival day while the code is still being prepared', () => {
    const preparing = page({
      isCheckedIn: true,
      items: [item({ code: { kind: 'preparing' } })],
    })
    expect(nightContactFor(preparing, true, PHONE)).toBe(PHONE)
  })

  test('stays hidden before the arrival day: the booking chat is the channel then', () => {
    expect(nightContactFor(page({}), false, PHONE)).toBeNull()
  })

  test('is null when no phone is set, on every screen', () => {
    expect(nightContactFor(page({}), true, null)).toBeNull()
  })

  test('still shows with a shown PIN, as before', () => {
    const withPin = page({
      isCheckedIn: true,
      items: [item({ code: { kind: 'pin', pin: '482915' } })],
    })
    expect(nightContactFor(withPin, false, PHONE)).toBe(PHONE)
  })

  test('still shows when "Code not working?" may be offered', () => {
    const window = { startsAt: new Date(0), endsAt: new Date(1) }
    expect(nightContactFor(page({ reportWindow: window }), false, PHONE)).toBe(
      PHONE,
    )
  })

  test('a lockbox fallback alone does not count as a door code', () => {
    const fallbackOnly = page({
      items: [
        item({ isFallback: true, code: { kind: 'static', code: '7319' } }),
      ],
    })
    expect(nightContactFor(fallbackOnly, false, PHONE)).toBeNull()
  })
})
