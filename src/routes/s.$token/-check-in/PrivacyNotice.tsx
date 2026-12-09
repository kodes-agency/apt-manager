// The privacy notice (spec 3.2; decisions 76, 90, 94, 119; GDPR Art. 13: given when the data is collected), in two
// layers. The short notice says who holds the data, why, and where it goes; it is shown before the first field of
// every guest's card, and nothing is typed before it. The full notice (the complete text on the controller, the
// legal basis and the processors, what is kept and for how long, and the guest's rights) opens from it. The step
// that asks the lead guest to tell the others offers the full notice again, closed. How long identity details, the
// house-rules acceptance and problem reports are kept comes from the settings (the check-in page's loader), so the
// notice says what the purge really does. Its version is PRIVACY_NOTICE_VERSION in the check-in module: bump it there
// when the meaning of these words changes.
import { getRouteApi } from '@tanstack/react-router'
import { useState } from 'react'
import type { RetentionView } from '#/server/guest/check-in'
import { Button, Card, Dialog, Heading, Prose, useT } from '#/ui'
import { checkInMessages } from './messages'
import { periodOf } from './privacy-periods'

/** How long a row's data is kept: days after check-out from a retention setting, or the fixed audit period. */
type Kept = keyof RetentionView | 'audit'

const DATA_ROWS = [
  ['privacyIdData', 'privacyIdPurpose', 'privacyIdBasis', 'idDays'],
  // The house-rules acceptance is cleared with the identity details.
  ['privacyRulesData', 'privacyRulesPurpose', 'privacyRulesBasis', 'idDays'],
  ['privacyAuditData', 'privacyAuditPurpose', 'privacyAuditBasis', 'audit'],
  [
    'privacyReportsData',
    'privacyReportsPurpose',
    'privacyReportsBasis',
    'problemDays',
  ],
] as const satisfies ReadonlyArray<readonly [string, string, string, Kept]>

const checkInRoute = getRouteApi('/s/$token/check-in')

/** The retention settings the check-in page was loaded with; the notice is only shown on that page. */
function useRetention(): RetentionView {
  const outcome = checkInRoute.useLoaderData()
  if (outcome.kind !== 'ok')
    throw new Error(
      'The privacy notice is shown only on a loaded check-in page',
    )
  return outcome.form.retention
}

/** The words of how long a row's data is kept. */
function useKeptWords(): (kept: Kept) => string {
  const t = useT(checkInMessages)
  const retention = useRetention()
  return (kept) => {
    if (kept === 'audit') return t('privacyAuditKept')
    const period = periodOf(retention[kept])
    return t('privacyAfterCheckOut', {
      period: t(period.key, { count: period.count }),
    })
  }
}

/** The short notice, with a button that opens the full one. */
export function PrivacyNotice() {
  const t = useT(checkInMessages)
  const [isOpen, setIsOpen] = useState(false)
  return (
    <Card tone="inset" title={t('privacyTitle')} titleLevel={3}>
      <dl className="check-in-privacy-short">
        <div>
          <dt>{t('privacyWhoLabel')}</dt>
          <dd>{t('privacyController')}</dd>
        </div>
        <div>
          <dt>{t('privacyWhyLabel')}</dt>
          <dd>{t('privacyShortWhy')}</dd>
        </div>
        <div>
          <dt>{t('privacyWhereLabel')}</dt>
          <dd>{t('privacyShortWhere')}</dd>
        </div>
      </dl>
      <div>
        <Button variant="quiet" onClick={() => setIsOpen(true)}>
          {t('privacyRead')}
        </Button>
      </div>
      <Dialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title={t('privacyDialogTitle')}
        size="md"
        actions={
          <Button variant="primary" onClick={() => setIsOpen(false)}>
            {t('privacyClose')}
          </Button>
        }
      >
        <FullPrivacyBody />
      </Dialog>
    </Card>
  )
}

/** The full notice behind a closed disclosure, for the step that offers it a second time. */
export function FullPrivacyNotice() {
  const t = useT(checkInMessages)
  return (
    <details className="check-in-privacy-full">
      <summary>{t('privacyFull')}</summary>
      <div className="check-in-privacy-full__body">
        <FullPrivacyBody />
      </div>
    </details>
  )
}

/** Every word of the notice: who and why, what is kept (one card per kind of data), and the guest's rights. */
function FullPrivacyBody() {
  const t = useT(checkInMessages)
  const keptWords = useKeptWords()
  return (
    <div className="check-in-privacy-body">
      <Heading level={3} size="sm">
        {t('privacyWhoTitle')}
      </Heading>
      <Prose>
        <p>{t('privacyController')}</p>
        <p>{t('privacyWhy')}</p>
        <p>{t('privacyWho')}</p>
      </Prose>
      <Heading level={3} size="sm">
        {t('privacyTableCaption')}
      </Heading>
      <ul className="check-in-kept" aria-label={t('privacyTableCaption')}>
        {DATA_ROWS.map(([data, purpose, basis, kept]) => (
          <li key={data} className="check-in-kept__item">
            <strong>{t(data)}</strong>
            <span>{t(purpose)}</span>
            <span>{t(basis)}</span>
            <span className="check-in-kept__period">
              {t('privacyKept', { period: keptWords(kept) })}
            </span>
          </li>
        ))}
      </ul>
      <Heading level={3} size="sm">
        {t('privacyRightsTitle')}
      </Heading>
      <Prose>
        <p>{t('privacyRights')}</p>
      </Prose>
    </div>
  )
}
