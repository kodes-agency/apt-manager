// The audit module keeps literal copies of the closed lists it checks details against (it cannot import access or
// guest-links: they import audit). These tests fail when an owner list changes and the copy is not updated. The
// copy of the settings keys is guarded in the settings module's tests, for the same reason.
import { describe, expect, test } from 'vitest'
import { ACCESS_GRANT_REVOKE_REASONS } from '#/modules/access'
import { ALERT_KINDS, NOTIFY_ERROR_KINDS } from '#/modules/alerts'
import { GUEST_LINK_REVOKE_REASONS } from '#/modules/guest-links'
import { PROBLEM_CATEGORIES } from '#/modules/problems'
import {
  ALERT_KINDS as ALERT_KINDS_COPY,
  GRANT_REVOKE_REASONS,
  LINK_REVOKE_REASONS,
  PROBLEM_CATEGORIES as PROBLEM_CATEGORIES_COPY,
  TEST_ALERT_OUTCOMES,
} from './code-lists'

describe('copies of the owner lists', () => {
  test('the grant revoke reasons are the access module list', () => {
    expect([...GRANT_REVOKE_REASONS].sort()).toEqual(
      [...ACCESS_GRANT_REVOKE_REASONS].sort(),
    )
  })

  test('the link revoke reasons are the guest-links list', () => {
    expect([...LINK_REVOKE_REASONS].sort()).toEqual(
      [...GUEST_LINK_REVOKE_REASONS].sort(),
    )
  })
})

describe('copy of the alert kinds', () => {
  test('the alert kinds are the alerts module list', () => {
    expect([...ALERT_KINDS_COPY].sort()).toEqual([...ALERT_KINDS].sort())
  })
})

describe('the test alert outcomes', () => {
  test('one failure code per Notifier error kind, plus sent and not set up', () => {
    expect([...TEST_ALERT_OUTCOMES].sort()).toEqual(
      [
        'sent',
        'not_set_up',
        ...NOTIFY_ERROR_KINDS.map((kind) => `failed_${kind}`),
      ].sort(),
    )
  })
})

describe('copy of the problem categories', () => {
  test('the categories are the problems module list', () => {
    expect([...PROBLEM_CATEGORIES_COPY]).toEqual([...PROBLEM_CATEGORIES])
  })
})
