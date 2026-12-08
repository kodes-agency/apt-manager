import { describe, expect, test } from 'vitest'
import * as guestLinks from './index'

describe('guest-links public API', () => {
  test('exposes the pure link rules, the repo queries, the fixed lists and nothing else', () => {
    expect(Object.keys(guestLinks).sort()).toEqual([
      'GENERIC_UNAVAILABLE',
      'GUEST_LINK_REVOKE_REASONS',
      'LINK_WRITE_ERROR_KINDS',
      'MAX_WRITE_TRIES',
      'applyCancelPlan',
      'applyReplacePlan',
      'buildGuestUrl',
      'findCurrentLink',
      'findLinkByTokenHash',
      'getLinkUrl',
      'insertLink',
      'isPastExpiry',
      'issueLink',
      'lastLinkWriteAt',
      'linkFailureSignal',
      'linkState',
      'listLinksNeedingWrite',
      'lockStayLinks',
      'markWriteFailed',
      'markWriteSucceeded',
      'parseGuestOrigin',
      'planCancellation',
      'planExpiryUpdate',
      'planLinkForStay',
      'planReinstate',
      'planReleaseHeld',
      'planReplace',
      'purgeLinksExpiredBefore',
      'recordLinkOpen',
      'recordOpen',
      'recordWriteFailure',
      'recordWriteSuccess',
      'resolveLink',
      'setLinkExpiry',
      'tryLockStayLinks',
      'unholdLink',
      'writeAfterLookUp',
      'writeEligibility',
      'writeErrorKindOf',
    ])
  })
})
