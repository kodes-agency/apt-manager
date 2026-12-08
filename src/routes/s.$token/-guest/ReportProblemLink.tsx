// "Report a problem" on the home and access pages, shown from the arrival day while the link works (spec 3.6). A
// full page load like every guest link, so the report page is saved for offline use too.
import { useT } from '#/ui'
import type { Locale } from '#/ui'
import { GuestLink } from './guest-link'
import { reportMessages } from './report-messages'

export function ReportProblemLink({
  token,
  lang,
}: {
  readonly token: string
  readonly lang: Locale | undefined
}) {
  const t = useT(reportMessages)
  return (
    <div className="report-link">
      <p className="report-link__hint">{t('linkHint')}</p>
      <div>
        <GuestLink
          to="/s/$token/report"
          token={token}
          lang={lang}
          look={{ variant: 'secondary' }}
        >
          {t('linkText')}
        </GuestLink>
      </div>
    </div>
  )
}
