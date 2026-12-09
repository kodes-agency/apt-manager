import { describe, expect, test } from 'vitest'
import * as guestLinks from './index'
import * as guestLinksServer from './index.server'

describe('guest-links public API', () => {
  test('the pure door exposes the link rules and the fixed lists', () => {
    expect(Object.keys(guestLinks).sort()).toEqual([
      'GUEST_LINK_REVOKE_REASONS',
      // Server-only, kept on the pure door until the e2e files that import it switch to the server door.
      'insertLink',
      'issueLink',
      'linkFailureSignal',
      'linkState',
      'parseGuestOrigin',
      'planExpiryUpdate',
      'planLinkForStay',
      'planReleaseHeld',
      'planReplace',
      'resolveLink',
      'writeEligibility',
      'writeErrorKindOf',
    ])
  })

  test('the server door exposes the repo queries and locks', () => {
    expect(Object.keys(guestLinksServer).sort()).toEqual([
      'applyCancelPlan',
      'applyReplacePlan',
      'findCurrentLink',
      'findLinkByTokenHash',
      'getLinkUrl',
      'insertLink',
      'lastLinkWriteAt',
      'listLinksNeedingWrite',
      'lockStayLinks',
      'markWriteFailed',
      'markWriteSucceeded',
      'purgeLinksExpiredBefore',
      'recordLinkOpen',
      'setLinkExpiry',
      'tryLockStayLinks',
      'unholdLink',
    ])
  })
})
