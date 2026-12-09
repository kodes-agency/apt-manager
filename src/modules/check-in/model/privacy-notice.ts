// The version of the guest privacy notice (decisions 76 and 119), stored with the lead guest's confirmation like the
// house-rules version is stored with their acceptance, so a confirmation says which words the guest was shown.
//
// Bump it by one in the same change as the notice's words (src/routes/s.$token/-check-in/messages.ts, the `privacy`
// entries) whenever their meaning changes in either language: the controller or the contact, the purposes or legal
// bases, the recipients or processors, what is kept, or the guest's rights. A typo or a layout change does not need a
// bump. The retention periods come from the settings (`retention.id_days`, `retention.problem_days`), not from this
// version: a change there is recorded by its own `settings_changed` audit row.
//
// PRIVACY_NOTICE_TEXT_HASH is the fingerprint of those words (src/routes/s.$token/-check-in/privacy-notice.test.ts
// computes it). A change to the words fails that test until the version is looked at and this hash is updated.
export const PRIVACY_NOTICE_VERSION = 1
export const PRIVACY_NOTICE_TEXT_HASH =
  'f0b0eb8bbbad1b6cb740178e7c0b92a53d6692d924a7b4c7931948c2bed4a3b3'
