// The version of the guest privacy notice (decisions 76 and 119), stored with the lead guest's confirmation like the
// house-rules version is stored with their acceptance, so a confirmation says which words the guest was shown.
//
// Bump it by one in the same change as the notice's words (src/routes/s.$token/-check-in/messages.ts, the `privacy`
// entries and the `period` words the retention periods are written with) whenever their meaning changes in either
// language: the controller or the contact, the purposes or legal bases, the recipients or processors, what is kept, or
// the guest's rights. A typo or a layout change does not need a bump. The retention periods themselves come from the
// settings (`retention.id_days`, `retention.problem_days`), not from this version. A consent stores this version, not
// the days the guest was shown; a change to the settings is recorded by a `settings_changed` audit row, which says
// that retention changed and when, not the value.
//
// PRIVACY_NOTICE_TEXT_HASH is the fingerprint of those words (src/routes/s.$token/-check-in/privacy-notice.test.ts
// computes it). A change to the words fails that test until the version is looked at and this hash is updated.
export const PRIVACY_NOTICE_VERSION = 1
export const PRIVACY_NOTICE_TEXT_HASH =
  'a61b70888802cad60f982df03c173b6ca655879ab6e2da976a06fcd2f61ad365'
