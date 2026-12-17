import { useId, useState } from 'react'
import type { ArrivalDetails, Bilingual } from '#/modules/guides'
import {
  Button,
  Dialog,
  Icon,
  LinkButton,
  Stack,
  VisuallyHidden,
  useLocale,
  useT,
} from '#/ui'
import { useCopyText } from '../-use-copy-text'
import { localText } from './local-text'
import { arrivalMessages } from './arrival-messages'

/** Only the pin leaves the app, and only on a guest's explicit tap. */
function Maps({
  pin,
  parking = false,
}: {
  readonly pin: string
  readonly parking?: boolean
}) {
  const [open, setOpen] = useState(false)
  const t = useT(arrivalMessages)
  const coordinate = encodeURIComponent(pin)
  const destinations = [
    [
      'Google Maps',
      'https://www.google.com/maps/search/?api=1&query=' + coordinate,
    ],
    ['Apple Maps', 'https://maps.apple.com/place?coordinate=' + coordinate],
  ] as const
  return (
    <>
      <Button
        size="sm"
        className="arrival-map"
        variant="secondary"
        icon="location"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {t(parking ? 'parkingMap' : 'maps')}
      </Button>
      <Dialog
        isOpen={open}
        onClose={() => setOpen(false)}
        title={t(parking ? 'parkingMap' : 'chooseMap')}
      >
        <Stack gap="sm">
          <bdi translate="no" className="arrival-pin">
            {pin}
          </bdi>
          {destinations.map(([name, url]) => (
            <LinkButton
              key={name}
              variant="secondary"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
            >
              {name}
              <Icon name="arrow" />
              <VisuallyHidden>{t('newTab')}</VisuallyHidden>
            </LinkButton>
          ))}
        </Stack>
      </Dialog>
    </>
  )
}

export function ArrivalAddress({
  address,
  pin,
}: Pick<ArrivalDetails, 'address' | 'pin'>) {
  const locale = useLocale()
  const t = useT(arrivalMessages)
  const first = localText(address, locale)
  const other = locale === 'en' ? 'bg' : 'en'
  const second = address[other] && address[other] !== first.text
  const hintId = useId()
  const { copy, state } = useCopyText(address.bg || address.en)
  const hint = second && locale === 'en'
  return (
    <Stack gap="sm">
      <div className="arrival-address" translate="no">
        <strong lang={first.lang}>{first.text}</strong>
        {second ? <span lang={other}>{address[other]}</span> : null}
      </div>
      <div className="arrival-actions">
        <Maps pin={pin} />
        <Button
          variant="secondary"
          size="sm"
          icon={state === 'copied' ? 'check' : 'copy'}
          aria-describedby={hint ? hintId : undefined}
          onClick={() => void copy()}
        >
          {t(state === 'copied' ? 'copied' : 'copy')}
        </Button>
      </div>
      {hint ? (
        <span className="ui-visually-hidden" id={hintId}>
          {t('copyLocal')}
        </span>
      ) : null}
      <span
        role="status"
        className={state === 'failed' ? 'arrival-hint' : 'ui-visually-hidden'}
      >
        {state === 'failed'
          ? t('copyFailed')
          : state === 'copied'
            ? t('copied')
            : ''}
      </span>
    </Stack>
  )
}

export function ArrivalText({ value }: { readonly value: Bilingual }) {
  const note = localText(value, useLocale())
  return (
    <span lang={note.lang} className="arrival-text">
      {note.text}
    </span>
  )
}

const modes = ['car', 'taxi', 'transit', 'airport'] as const
type Mode = (typeof modes)[number]

function TravelOptions({ details }: { readonly details: ArrivalDetails }) {
  const t = useT(arrivalMessages)
  const [selected, select] = useState<Mode | null>(null)
  const available = modes.filter(
    (mode) =>
      details[mode].en ||
      details[mode].bg ||
      (mode === 'car' && details.parkingPin),
  )
  const active =
    selected && available.includes(selected) ? selected : available.at(0)
  if (!active) return null
  return (
    <Stack gap="sm">
      {available.length === 1 ? (
        <strong>{t(active)}</strong>
      ) : (
        <div role="group" aria-label={t('routes')} className="arrival-modes">
          {available.map((mode) => (
            <button
              type="button"
              key={mode}
              aria-pressed={mode === active}
              onClick={() => select(mode)}
            >
              {t(mode)}
            </button>
          ))}
        </div>
      )}
      <div className="arrival-route" aria-live="polite">
        <ArrivalText value={details[active]} />
        {active === 'car' && details.parkingPin ? (
          <Maps pin={details.parkingPin} parking />
        ) : null}
      </div>
    </Stack>
  )
}

/** Shared by the actual guide, the editor's draft preview and its saved preview. */
export function ArrivalBlock({
  details,
}: {
  readonly details: ArrivalDetails
}) {
  const t = useT(arrivalMessages)
  return (
    <Stack gap="lg" className="arrival-block">
      <ArrivalAddress address={details.address} pin={details.pin} />
      <TravelOptions details={details} />
      <div className="arrival-landmark">
        <Icon name="location" />
        <div>
          <p className="ui-kicker">{t('entrance')}</p>
          <strong>
            <ArrivalText value={details.entrance} />
          </strong>
        </div>
      </div>
    </Stack>
  )
}
