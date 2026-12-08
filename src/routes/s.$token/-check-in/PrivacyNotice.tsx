// The privacy notice (spec 3.2; decisions 76, 90, 94, 119; GDPR Art. 13: given when the data is collected). It sits at
// the start of the form, above the first field, so the guest reads who holds the data, why and who receives it
// before typing any: that short notice is always visible, and the full notice (what is kept, why, on what basis, for
// how long, and the guest's rights) opens from it. The step that asks the lead guest to tell the others offers the
// full notice again, closed, so nobody has to read it twice.
import { Card, Prose, useT } from '#/ui'
import { checkInMessages } from './messages'

const DATA_ROWS = [
  ['privacyIdData', 'privacyIdPurpose', 'privacyIdBasis', 'privacyIdKept'],
  [
    'privacyRulesData',
    'privacyRulesPurpose',
    'privacyRulesBasis',
    'privacyRulesKept',
  ],
  [
    'privacyAuditData',
    'privacyAuditPurpose',
    'privacyAuditBasis',
    'privacyAuditKept',
  ],
  [
    'privacyReportsData',
    'privacyReportsPurpose',
    'privacyReportsBasis',
    'privacyReportsKept',
  ],
] as const

/** The short notice, with the full one under it. */
export function PrivacyNotice() {
  const t = useT(checkInMessages)
  return (
    <Card tone="inset" title={t('privacyTitle')} titleLevel={3}>
      <Prose>
        <p>{t('privacyController')}</p>
        <p>{t('privacyWhy')}</p>
        <p>{t('privacyWho')}</p>
      </Prose>
      <FullPrivacyNotice />
    </Card>
  )
}

/** The full notice: the table of what is kept and the guest's rights, opened on request. */
export function FullPrivacyNotice() {
  const t = useT(checkInMessages)
  return (
    <details className="check-in-privacy-full">
      <summary>{t('privacyFull')}</summary>
      <div className="check-in-privacy-full__body">
        <div
          className="check-in-table-wrap"
          role="region"
          aria-label={t('privacyTableCaption')}
          tabIndex={0}
        >
          <table className="check-in-table">
            <caption>{t('privacyTableCaption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('privacyColData')}</th>
                <th scope="col">{t('privacyColPurpose')}</th>
                <th scope="col">{t('privacyColBasis')}</th>
                <th scope="col">{t('privacyColKept')}</th>
              </tr>
            </thead>
            <tbody>
              {DATA_ROWS.map(([data, purpose, basis, kept]) => (
                <tr key={data}>
                  <th scope="row">{t(data)}</th>
                  <td>{t(purpose)}</td>
                  <td>{t(basis)}</td>
                  <td>{t(kept)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Prose>
          <p>{t('privacyRights')}</p>
        </Prose>
      </div>
    </details>
  )
}
