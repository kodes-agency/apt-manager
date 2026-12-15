import { QRCodeSVG } from 'qrcode.react'
import { Dialog, defineCatalogue, useT } from '#/ui'
import { wifiQr } from './wifi-qr'
import type { WifiDetails } from './wifi-qr'

const messages = defineCatalogue({
  en: {
    title: 'Scan to join Wi-Fi',
    scan: 'Open the camera on another phone, scan this code and tap Join.',
    privacy:
      'This code includes the password. Only show it to people staying with you.',
    code: 'Wi-Fi QR code',
  },
  bg: {
    title: 'Свързване с Wi-Fi',
    scan: 'Отворете камерата на друг телефон, сканирайте кода и изберете „Свързване“.',
    privacy:
      'Кодът съдържа паролата. Покажете го само на хората, с които сте отседнали.',
    code: 'QR код за Wi-Fi',
  },
})

// The SVG stays on this device. No URL, external renderer, saved image or share sheet.
export function WifiQrDialog({
  wifi,
  isOpen,
  onClose,
}: {
  readonly wifi: WifiDetails
  readonly isOpen: boolean
  readonly onClose: () => void
}) {
  const t = useT(messages)
  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={t('title')}
      description={t('scan')}
    >
      {isOpen ? (
        <div className="wifi-qr">
          <QRCodeSVG
            value={wifiQr(wifi)}
            size={288}
            marginSize={4}
            level="M"
            role="img"
            aria-label={t('code')}
          />
          <bdi className="wifi-value" translate="no">
            {wifi.network}
          </bdi>
          <p>{t('privacy')}</p>
        </div>
      ) : null}
    </Dialog>
  )
}
