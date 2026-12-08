// The check-in page's footer line: the open-source notices of the scanner and the fonts (/licences).
import { Link } from '@tanstack/react-router'
import { Text, useLocale, useT } from '#/ui'
import { scannerMessages } from './messages'

export function LicencesLink() {
  const t = useT(scannerMessages)
  const locale = useLocale()
  return (
    <footer className="scan-licences">
      <Text size="sm" tone="soft">
        <Link to="/licences" search={{ lang: locale }}>
          {t('licencesLink')}
        </Link>
      </Text>
    </footer>
  )
}
