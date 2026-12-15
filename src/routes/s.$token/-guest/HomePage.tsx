// The guest home: where the stay is, the one next step, the dates, and directions from the first visit (decision
// 97). A held link or a stay that is no longer booked shows the neutral notice only (spec 3.1, decision 118). On the
// departure day the next step is check-out, and from the arrival day a quiet line says where to ask for an early
// check-in or a late check-out (decision 167).
import { useEffect } from 'react'
import { accessPointTitle } from '#/modules/access'
import { saveForOffline } from '#/pwa/save-for-offline'
import {
  Card,
  FactList,
  Heading,
  Lede,
  Notice,
  Stack,
  Text,
  formatDay,
  formatSofiaDateTime,
  useLocale,
  useT,
} from '#/ui'
import type { Locale } from '#/ui'
import type {
  GuestHome,
  GuestHomeResult,
  HomeNextStep,
  HomeStage,
} from '#/server/guest/home'
import type { HouseRulesView } from '#/server/guest/check-in'
import type { GuestGuideLink } from '#/server/guest/guides'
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
  return (
    <Stack gap="xl">
      <Stack gap="md">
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
        {home.waitingForApartment ? (
          <Notice tone="info" title={t('confirmingTitle')} announce="none">
            {t('confirmingText')}
          </Notice>
        ) : null}
      </Stack>
      {home.nextStep === 'check_out' ? (
        <CheckOutCard
          home={home}
          guides={checkOutGuides}
          canWrite={canWrite}
          token={token}
          lang={lang}
        />
      ) : (
        <NextStep home={home} token={token} lang={lang} />
      )}
      {home.wifi ? (
        <WifiCard
          wifi={home.wifi}
          token={token}
          lang={lang}
          canWrite={canWrite}
        />
      ) : null}
      <Stack gap="sm">
        <StayFacts home={home} />
        <AskLine home={home} canWrite={canWrite} token={token} lang={lang} />
      </Stack>
      {houseRules === null ? null : <HouseRulesCard rules={houseRules} />}
      <Directions directions={home.directions} />
    </Stack>
  )
}

function StayFacts({ home }: { readonly home: GuestHome }) {
  const t = useT(homeMessages)
  const locale = useLocale()
  const when = (day: string, instant: string | null) =>
    instant === null
      ? formatDay(day, locale)
      : formatSofiaDateTime(new Date(instant), locale)
  return (
    <FactList
      facts={[
        {
          term: t('arrival'),
          value: when(home.arrivalOn, home.checkInAt),
        },
        {
          term: t('departure'),
          value: when(home.departureOn, home.checkOutAt),
        },
        {
          term: t('apartment'),
          // The apartment's name is a name: page translation must leave it as it is.
          value:
            home.apartmentName === null ? (
              t('apartmentPending')
            ) : (
              <span translate="no">{home.apartmentName}</span>
            ),
        },
      ]}
    />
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

type NextStepText = {
  readonly title: 'checkInTitle' | 'seeCodeTitle' | 'checkedInTitle'
  readonly text: 'checkInText' | 'seeCodeText' | 'checkedInText'
}

const STEP_TEXTS = {
  check_in: { title: 'checkInTitle', text: 'checkInText' },
  see_code: { title: 'seeCodeTitle', text: 'seeCodeText' },
  confirming: { title: 'checkedInTitle', text: 'checkedInText' },
} as const satisfies Partial<Record<HomeNextStep, NextStepText>>

function NextStep({
  home,
  token,
  lang,
}: {
  readonly home: GuestHome
  readonly token: string
  readonly lang: Locale | undefined
}) {
  const t = useT(homeMessages)
  const step = home.nextStep
  if (step === 'enjoy' || step === 'thanks') {
    return (
      <Card
        padding="lg"
        kicker={t('nextStep')}
        title={step === 'enjoy' ? t('enjoyTitle') : t('thanksTitle')}
      >
        <Stack gap="md">
          <Lede>{step === 'enjoy' ? t('enjoyText') : t('thanksText')}</Lede>
          {step === 'enjoy' ? (
            <div>
              <GuestLink
                to="/s/$token/access"
                token={token}
                lang={lang}
                look={{ variant: 'secondary', size: 'lg' }}
              >
                {t('accessButton')}
              </GuestLink>
            </div>
          ) : null}
        </Stack>
      </Card>
    )
  }
  if (step === 'check_out') return null
  const texts = STEP_TEXTS[step]
  return (
    <Card padding="lg" kicker={t('nextStep')} title={t(texts.title)}>
      <Stack gap="md">
        <Lede>{t(texts.text)}</Lede>
        {step === 'confirming' ? null : (
          <div>
            <GuestLink
              to={
                step === 'check_in' ? '/s/$token/check-in' : '/s/$token/access'
              }
              token={token}
              lang={lang}
              look={{ variant: 'primary', size: 'lg' }}
            >
              {step === 'check_in' ? t('checkInButton') : t('accessButton')}
            </GuestLink>
          </div>
        )}
        {/* Decision 89: check-in is a condition of the door code, so the owner's release is offered as the way in
            for a guest who will not do it. */}
        {step === 'check_in' ? (
          <Text size="sm" tone="soft">
            {t('checkInOtherWay')}
          </Text>
        ) : null}
      </Stack>
    </Card>
  )
}

function Directions({
  directions,
}: {
  readonly directions: GuestHome['directions']
}) {
  const t = useT(homeMessages)
  const locale = useLocale()
  if (directions.length === 0) return null
  return (
    <Card tone="inset" title={t('directionsTitle')}>
      <Stack gap="md">
        {directions.map((direction, index) => (
          <div key={`${direction.name}-${index}`}>
            <Heading level={3} size="sm">
              {accessPointTitle(direction, locale)}
            </Heading>
            <p className="ui-text guest-text">
              {direction.instructions[locale]}
            </p>
          </div>
        ))}
      </Stack>
    </Card>
  )
}
