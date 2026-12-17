import type { ReactNode } from 'react'
import { useState } from 'react'
import type { GuestArrival, GuestGuide } from '#/server/guest/guides'
import { Card, Icon, Stack, useT } from '#/ui'
import type { Locale } from '#/ui'
import { ArrivalAddress, ArrivalText } from '../../-guides/ArrivalDetails'
import { arrivalMessages } from '../../-guides/arrival-messages'
import { GuideLink } from '../../-guides/GuideLink'
import { AskWhere } from './AskTheHost'
import { GuestLink } from './guest-link'
import { useWindowEnded } from './use-window-ended'

interface Props {
  readonly arrival: GuestArrival
  readonly token: string
  readonly lang: Locale | undefined
}

function Apartment({ arrival }: { readonly arrival: GuestArrival }) {
  const t = useT(arrivalMessages)
  const { apartment } = arrival
  if (!apartment) return null
  return (
    <>
      {apartment.floor === null ? null : (
        <>{t('floor', { number: apartment.floor })} · </>
      )}
      <bdi translate="no">{apartment.name}</bdi>
    </>
  )
}

/** Decorative only. A missing, offline or replaced image must never hide the text or the link. */
function Cover({ src }: { readonly src: string | null }) {
  const [failed, setFailed] = useState(false)
  return src && !failed ? (
    <img
      className="arrival-cover"
      loading="lazy"
      decoding="async"
      width="72"
      height="64"
      src={src}
      alt=""
      onError={() => setFailed(true)}
    />
  ) : (
    <span className="arrival-cover">
      <Icon name="steps" />
    </span>
  )
}

function ArrivalLink({
  arrival,
  token,
  lang,
  door = false,
  showApartment = false,
}: { readonly door?: boolean; readonly showApartment?: boolean } & Props) {
  const t = useT(arrivalMessages)
  const target = door ? arrival.door : arrival.building
  if (!target) return null
  const { coverId, slug } = target
  const src = coverId ? `/s/${token}/photos/${slug}/${coverId}` : null
  const label = door
    ? t(coverId ? 'doorPhotos' : 'door')
    : arrival.building?.hasParking
      ? t(coverId ? 'buildingPhotos' : 'building')
      : t(coverId ? 'routePhotos' : 'route')
  return (
    <GuideLink className="arrival-link" token={token} slug={slug} lang={lang}>
      <Cover src={src} key={src} />
      <span>
        <strong>{label}</strong>
        <span className="arrival-link__detail">
          {!door && arrival.building ? (
            <>
              <ArrivalText value={arrival.building.entrance} />
              {showApartment && arrival.apartment ? ' · ' : null}
            </>
          ) : null}
          {showApartment ? <Apartment arrival={arrival} /> : null}
        </span>
      </span>
      <Icon name="next" />
    </GuideLink>
  )
}

/** Keep the final turn next to the code, without loading the whole guide to find it. */
export function ArrivalCard({
  access = false,
  children,
  ...props
}: Props & { readonly access?: boolean; readonly children?: ReactNode }) {
  const { arrival } = props
  const ended = useWindowEnded(arrival.until, arrival.serverNow)
  const t = useT(arrivalMessages)
  if (ended) return null
  const { door, building } = arrival
  const showDoor = access || !building
  return (
    <Card
      className="stay-directions arrival-card"
      title={
        <>
          <Icon name="location" />
          {access && arrival.apartment ? (
            <Apartment arrival={arrival} />
          ) : (
            t('home')
          )}
        </>
      }
    >
      {!access && building ? (
        <ArrivalAddress address={building.address} pin={building.pin} />
      ) : null}
      {showDoor && door ? (
        <p className="ui-text">
          <ArrivalText value={door.body} />
        </p>
      ) : null}
      {showDoor && door ? (
        <ArrivalLink {...props} showApartment={!access} door />
      ) : null}
      {building ? <ArrivalLink {...props} showApartment={!access} /> : null}
      {children}
    </Card>
  )
}

export function FinishArrival({
  slug,
  ...props
}: Props & {
  readonly slug: string
  readonly arrival: NonNullable<GuestGuide['arrival']>
}) {
  const t = useT(arrivalMessages)
  const { arrival, token, lang } = props
  const { apartment, door } = arrival
  return (
    <Stack gap="md">
      {apartment ? (
        door && door.slug !== slug ? (
          <Card tone="inset" title={<Apartment arrival={arrival} />}>
            <p className="ui-text">
              <ArrivalText value={door.body} />
            </p>
            <ArrivalLink {...props} door />
          </Card>
        ) : (
          <strong>
            <Apartment arrival={arrival} />
          </strong>
        )
      ) : (
        <p className="ui-text">{t('waiting')}</p>
      )}
      <div className="arrival-help">
        <div>
          <strong>{t('help')}</strong>{' '}
          <AskWhere
            hasBookingChat={arrival.hasBookingChat}
            canWrite={arrival.canWrite}
            token={token}
            lang={lang}
          />
        </div>
        <GuestLink
          to="/s/$token/access"
          token={token}
          lang={lang}
          look={{ variant: 'primary' }}
        >
          {t('access')}
          <Icon name="arrow" />
        </GuestLink>
      </div>
    </Stack>
  )
}
