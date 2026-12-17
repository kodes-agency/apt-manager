// The guest home: where the stay is, the one next step, the dates, and directions from the first visit (decision
// 97). A held link or a stay that is no longer booked shows the neutral notice only (spec 3.1, decision 118). On the
// departure day the next step is check-out, and from the arrival day a quiet line says where to ask for an early
// check-in or a late check-out (decision 167).
import { useEffect } from 'react'
import { accessPointTitle } from '#/modules/access'
import { saveForOffline } from '#/pwa/save-for-offline'
import {
  Card,
  Icon,
  Heading,
  Notice,
  Stack,
  Text,
  formatDay,
  useLocale,
  useT,
} from '#/ui'
import type { IconName, Locale } from '#/ui'
import { sofiaDateOf, sofiaTimeOf } from '#/shared/sofia-time'
import type {
  GuestHome,
  GuestHomeResult,
  HomeNextStep,
  HomeStage,
} from '#/server/guest/home'
import type { HouseRulesView } from '#/server/guest/check-in'
import { ArrivalCard } from './Arrival'
import type { GuestArrival, GuestGuideLink } from '#/server/guest/guides'
import { AskTheHost } from './AskTheHost'
import { askQuestionFor } from './ask-question'
import { CheckOutCard } from './CheckOutCard'
import { GuestLink } from './guest-link'
import { HouseRulesCard } from './HouseRules'
import { WifiCard } from './WifiCard'
import { homeMessages } from './home-messages'

interface HomePageProps {
  readonly token: string
  readonly lang: Locale | undefined
  readonly result: GuestHomeResult
  readonly arrival: GuestArrival | null
  /** The house rules to keep in sight, or null (none highlighted, or the stay is over). */
  readonly houseRules: HouseRulesView | null
  /** The check-out guides the stay sees now, for the departure-day card. */
  readonly checkOutGuides: readonly GuestGuideLink[]
  /** The report page takes messages now: the way to write to us for a booking without a platform chat. */
  readonly canWrite: boolean
}

const STAGE_KICKERS = {
  before_arrival: 'kickerBefore',
  arrival_day: 'kickerArrival',
  during_stay: 'kickerDuring',
  after_stay: 'kickerAfter',
} as const satisfies Record<HomeStage, string>

export function HomePage({
  token,
  lang,
  result,
  arrival,
  houseRules,
  checkOutGuides,
  canWrite,
}: HomePageProps) {
  const t = useT(homeMessages)
  useEffect(() => {
    void saveForOffline()
  }, [])
  if (result.kind === 'notice') {
    return (
      <Stack gap="lg">
        <Heading level={1} kicker={t('kickerBefore')}>
          {t('welcome')}
        </Heading>
        <Notice tone="info" title={t('heldTitle')} announce="none">
          {t('heldText')}
        </Notice>
      </Stack>
    )
  }
  const { home } = result
  const action =
    home.nextStep === 'check_out' ? (
      <CheckOutCard
        home={home}
        guides={checkOutGuides}
        canWrite={canWrite}
        token={token}
        lang={lang}
      />
    ) : (
      <NextStep
        step={home.nextStep}
        hasBookingChat={home.hasBookingChat}
        token={token}
        lang={lang}
      />
    )
  const extras = (
    <>
      {home.wifi ? (
        <WifiCard
          wifi={home.wifi}
          token={token}
          lang={lang}
          canWrite={canWrite}
        />
      ) : null}
      <AskLine home={home} canWrite={canWrite} token={token} lang={lang} />
    </>
  )
  const rules =
    houseRules === null ? null : <HouseRulesCard rules={houseRules} />
  return (
    <Stack gap="lg" className="guest-home">
      <div className="stay-summary">
        <div className="guest-panorama">
          <Heading
            level={1}
            kicker={t(
              home.nextStep === 'check_out'
                ? 'kickerDeparture'
                : STAGE_KICKERS[home.stage],
            )}
          >
            {home.apartmentName === null
              ? t('welcome')
              : t('welcomeApartment', { apartment: home.apartmentName })}
          </Heading>
        </div>
        <StayFacts home={home} />
      </div>
      {home.waitingForApartment ? (
        <Notice tone="info" title={t('confirmingTitle')} announce="none">
          {t('confirmingText')}
        </Notice>
      ) : null}
      <div className="guest-columns">
        {arrival ? (
          <>
            {action}
            <ArrivalCard arrival={arrival} token={token} lang={lang}>
              <DirectionNotes directions={home.directions} />
            </ArrivalCard>
            {home.wifi || askQuestionFor(home) ? (
              <Stack gap="lg" className="arrival-extras">
                {extras}
              </Stack>
            ) : null}
            {rules}
          </>
        ) : (
          <>
            <Stack gap="lg">
              {action}
              {extras}
            </Stack>
            {home.directions.length > 0 || rules ? (
              <Stack gap="lg">
                <Directions directions={home.directions} />
                {rules}
              </Stack>
            ) : null}
          </>
        )}
      </div>
    </Stack>
  )
}

function StayFacts({ home }: { readonly home: GuestHome }) {
  const t = useT(homeMessages)
  const locale = useLocale()
  const when = (day: string, instant: string | null) => {
    const date = instant === null ? null : new Date(instant)
    return (
      <dd>
        <span>{formatDay(date ? sofiaDateOf(date) : day, locale)}</span>
        {date ? <span className="stay-time">{sofiaTimeOf(date)}</span> : null}
      </dd>
    )
  }
  return (
    <dl className="stay-facts">
      <div>
        <dt>
          <Icon name="calendar" />
          {t('arrival')}
        </dt>
        {when(home.arrivalOn, home.checkInAt)}
      </div>
      <div>
        <dt>
          <Icon name="clock" />
          {t('departure')}
        </dt>
        {when(home.departureOn, home.checkOutAt)}
      </div>
      <div>
        <dt>
          <Icon name="bed" />
          {t('apartment')}
        </dt>
        <dd>
          {home.apartmentName === null ? (
            t('apartmentPending')
          ) : (
            <span translate="no">{home.apartmentName}</span>
          )}
        </dd>
      </div>
    </dl>
  )
}

function AskLine({
  home,
  canWrite,
  token,
  lang,
}: {
  readonly home: GuestHome
  readonly canWrite: boolean
  readonly token: string
  readonly lang: Locale | undefined
}) {
  const question = askQuestionFor(home)
  if (question === null) return null
  return (
    <AskTheHost
      question={question}
      hasBookingChat={home.hasBookingChat}
      canWrite={canWrite}
      token={token}
      lang={lang}
      size="sm"
      tone="soft"
    />
  )
}

type GuestStep = Exclude<HomeNextStep, 'check_out'>

const STEP_TEXTS = {
  check_in: { title: 'checkInTitle', text: 'checkInText', icon: 'id' },
  see_code: { title: 'seeCodeTitle', text: 'seeCodeText', icon: 'key' },
  confirming: { title: 'checkedInTitle', text: 'checkedInText', icon: 'check' },
  enjoy: { title: 'enjoyTitle', text: 'enjoyText', icon: 'key' },
  thanks: { title: 'thanksTitle', text: 'thanksText', icon: 'home' },
} as const satisfies Record<
  GuestStep,
  { title: string; text: string; icon: IconName }
>

function NextStep({
  step,
  hasBookingChat,
  token,
  lang,
}: {
  readonly step: GuestStep
  readonly hasBookingChat: boolean
  readonly token: string
  readonly lang: Locale | undefined
}) {
  const t = useT(homeMessages)
  const texts = STEP_TEXTS[step]
  const hasAction = step !== 'confirming' && step !== 'thanks'
  return (
    <Card
      className="stay-next"
      kicker={hasAction ? t('nextStep') : undefined}
      title={t(texts.title)}
      actions={<Icon name={texts.icon} />}
    >
      <Text tone="soft">{t(texts.text)}</Text>
      {hasAction ? (
        <GuestLink
          to={step === 'check_in' ? '/s/$token/check-in' : '/s/$token/access'}
          token={token}
          lang={lang}
          look={{ variant: 'primary', size: 'lg' }}
        >
          {step === 'check_in' ? t('checkInButton') : t('accessButton')}
          <Icon name="arrow" />
        </GuestLink>
      ) : null}
      {/* Keep the alternative to online check-in alongside the action (decision 89). */}
      {step === 'check_in' ? (
        <Text size="sm" tone="soft">
          {t(hasBookingChat ? 'checkInOtherWay' : 'checkInOtherWayDirect')}
        </Text>
      ) : null}
    </Card>
  )
}

interface NotesProps {
  readonly directions: GuestHome['directions']
}

function Directions({ directions }: NotesProps) {
  const t = useT(homeMessages)
  if (directions.length === 0) return null
  return (
    <Card
      className="stay-directions"
      title={
        <>
          <Icon name="location" />
          {t('directionsTitle')}
        </>
      }
    >
      <DirectionNotes directions={directions} />
    </Card>
  )
}

function DirectionNotes({ directions }: NotesProps) {
  const locale = useLocale()
  if (directions.length === 0) return null
  return (
    <Stack gap="md">
      {directions.map((direction, index) => (
        <div key={`${direction.name}-${index}`}>
          <Heading level={3} size="sm">
            {accessPointTitle(direction, locale)}
          </Heading>
          <p className="ui-text guest-text">{direction.instructions[locale]}</p>
        </div>
      ))}
    </Stack>
  )
}
