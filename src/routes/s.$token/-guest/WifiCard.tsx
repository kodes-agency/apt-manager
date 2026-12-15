import { useId, useState } from 'react'
import type { GuestHome } from '#/server/guest/home'
import { Button, Icon, defineCatalogue, useT } from '#/ui'
import type { Locale } from '#/ui'
import { useCopyText } from '../../-use-copy-text'
import { WifiQrDialog } from '../../-wifi/WifiQrDialog'
import { GuestLink } from './guest-link'
import { useWindowEnded } from './use-window-ended'

export const wifiMessages = defineCatalogue({
  en: {
    title: 'Guest Wi-Fi',
    copy: 'Copy password',
    copied: 'Password copied',
    show: 'Show password',
    hide: 'Hide password',
    join: 'In Wi-Fi settings, select this network and paste the password.',
    failed: 'Copying is blocked. Show the password to select it or type it in.',
    qr: 'Show QR code',
    trouble: 'Wi-Fi trouble?',
  },
  bg: {
    title: 'Wi-Fi за гости',
    copy: 'Копирай паролата',
    copied: 'Паролата е копирана',
    show: 'Покажи паролата',
    hide: 'Скрий паролата',
    join: 'В настройките за Wi-Fi изберете тази мрежа и поставете паролата.',
    failed:
      'Копирането е блокирано. Покажете паролата и я маркирайте или я въведете ръчно.',
    qr: 'Покажи QR код',
    trouble: 'Проблем с Wi-Fi?',
  },
})

interface WifiCardProps {
  readonly wifi: NonNullable<GuestHome['wifi']>
  readonly token: string
  readonly lang: Locale | undefined
  readonly canWrite: boolean
}

export function WifiCard({ wifi, token, lang, canWrite }: WifiCardProps) {
  const t = useT(wifiMessages)
  const title = useId()
  const passwordId = useId()
  const [revealed, reveal] = useState(false)
  const [qr, showQr] = useState(false)
  const { state, copy } = useCopyText(wifi.password)
  const expired = useWindowEnded(wifi.until, wifi.serverNow)
  if (expired) return null
  const copied = state === 'copied'
  return (
    <section className="wifi-card" aria-labelledby={title}>
      <div className="wifi-card__face">
        <h2 className="wifi-card__title" id={title}>
          <Icon name="wifi" />
          {t('title')}
        </h2>
        <bdi className="wifi-value wifi-card__network" translate="no">
          {wifi.network}
        </bdi>
        <div className="wifi-card__actions">
          <Button icon={copied ? 'check' : 'copy'} onClick={() => void copy()}>
            {copied ? t('copied') : t('copy')}
          </Button>
          <Button
            variant="quiet"
            aria-expanded={revealed}
            aria-controls={passwordId}
            onClick={() => reveal(!revealed)}
          >
            {revealed ? t('hide') : t('show')}
          </Button>
        </div>
        <div id={passwordId} hidden={!revealed}>
          {revealed ? (
            <bdi className="wifi-value wifi-card__password" translate="no">
              {wifi.password}
            </bdi>
          ) : null}
        </div>
        <p className="wifi-card__hint" role="status">
          {copied ? (
            <span className="ui-visually-hidden">{t('copied')}. </span>
          ) : null}
          {state === 'failed' ? t('failed') : t('join')}
        </p>
      </div>
      <div className="wifi-card__foot">
        <Button variant="quiet" icon="qr" onClick={() => showQr(true)}>
          {t('qr')}
        </Button>
        {canWrite ? (
          <GuestLink
            to="/s/$token/report"
            token={token}
            lang={lang}
            hash="wifi"
          >
            {t('trouble')}
          </GuestLink>
        ) : null}
      </div>
      <WifiQrDialog wifi={qr ? wifi : null} onClose={() => showQr(false)} />
    </section>
  )
}
