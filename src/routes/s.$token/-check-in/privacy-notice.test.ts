// Ties the privacy notice's words to PRIVACY_NOTICE_VERSION: the version is stored with each confirmation as evidence
// of which words the guest was shown, so a change to the words must not slip through without a decision about it.
import { createHash } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import {
  PRIVACY_NOTICE_TEXT_HASH,
  PRIVACY_NOTICE_VERSION,
} from '#/modules/check-in'
import { LOCALES } from '#/ui'
import { checkInMessages } from './messages'

// The notice's own entries, and the words its retention periods are written with (privacy-periods.ts).
const isNoticeKey = (key: string): boolean =>
  key.startsWith('privacy') || key.startsWith('period')

/** Every notice entry of the catalogue in both languages, in a fixed order, as one fingerprint. */
function privacyNoticeTextHash(): string {
  const entries = LOCALES.flatMap((locale) =>
    Object.entries(checkInMessages[locale])
      .filter(([key]) => isNoticeKey(key))
      .map(([key, text]) => [locale, key, text]),
  ).sort(([aLocale, aKey], [bLocale, bKey]) =>
    `${aLocale}.${aKey}`.localeCompare(`${bLocale}.${bKey}`),
  )
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex')
}

describe('the privacy notice words and their version', () => {
  test('are covered by the stored fingerprint, so a changed text needs a decision about the version', () => {
    expect(
      privacyNoticeTextHash(),
      'The privacy notice text (the `privacy` and `period` entries in messages.ts, English or Bulgarian) changed. If its meaning ' +
        'changed (controller, purposes, legal bases, recipients, what is kept, rights), raise PRIVACY_NOTICE_VERSION ' +
        `(now ${PRIVACY_NOTICE_VERSION}) in src/modules/check-in/model/privacy-notice.ts. A typo or layout change ` +
        'needs no new version. Either way, set PRIVACY_NOTICE_TEXT_HASH in the same file to the Received hash below.',
    ).toBe(PRIVACY_NOTICE_TEXT_HASH)
  })

  test('the fingerprint covers both languages and the whole notice', () => {
    const t = Object.keys(checkInMessages.en).filter(isNoticeKey)
    expect(t).toContain('privacyController')
    expect(t).toContain('privacyRights')
    expect(t).toContain('periodYears')
    expect(t).toContain('periodDays')
    expect(Object.keys(checkInMessages.bg).filter(isNoticeKey)).toEqual(t)
  })
})
