import { QRCodeSVG } from 'qrcode.react'
import { WIFI_QR_OPTIONS, wifiQr } from '#/shared/wifi-qr'
import type { WifiDetails, WifiQrImage } from '#/shared/wifi-qr'
import { Dialog, defineCatalogue, useT } from '#/ui'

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

// Guests and unsaved drafts render locally. A saved owner preview arrives as an image.
export function WifiQrDialog({
  wifi,
  onClose,
}: {
  readonly wifi: WifiDetails | WifiQrImage | null
  readonly onClose: () => void
}) {
  const t = useT(messages)
  return (
    <Dialog
      isOpen={wifi !== null}
      onClose={onClose}
      title={t('title')}
      description={t('scan')}
    >
      {wifi ? (
        <div className="wifi-qr">
          {'image' in wifi ? (
            <img
              src={wifi.image}
              alt={t('code')}
              width={WIFI_QR_OPTIONS.size}
              height={WIFI_QR_OPTIONS.size}
            />
          ) : (
            <QRCodeSVG
              {...WIFI_QR_OPTIONS}
              value={wifiQr(wifi)}
              role="img"
              aria-label={t('code')}
            />
          )}
          <bdi className="wifi-value" translate="no">
            {wifi.network}
          </bdi>
          <p>{t('privacy')}</p>
        </div>
      ) : null}
    </Dialog>
  )
}
