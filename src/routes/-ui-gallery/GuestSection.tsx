import {
  Button,
  Card,
  DoorCode,
  FactList,
  LinkButton,
  Stepper,
  formatSofiaDateTime,
  useLocale,
  useT,
} from '#/ui'
import { BothLanguages, GallerySection, Specimen } from './Specimen'
import { galleryMessages } from './gallery-messages'

const ARRIVAL = new Date('2026-12-11T13:00:00Z')
const DEPARTURE = new Date('2026-12-14T09:00:00Z')

function StaySample() {
  const t = useT(galleryMessages)
  const locale = useLocale()
  return (
    <Card
      padding="lg"
      title={t('welcomeTitle')}
      titleLevel={3}
      kicker={t('welcomeKicker')}
    >
      <FactList
        facts={[
          { term: t('arrival'), value: formatSofiaDateTime(ARRIVAL, locale) },
          {
            term: t('departure'),
            value: formatSofiaDateTime(DEPARTURE, locale),
          },
          { term: t('guests'), value: t('guestsValue', { count: 2 }) },
        ]}
      />
      <div className="gallery-row">
        <Button variant="primary" size="lg" isWide icon="arrow">
          {t('checkIn')}
        </Button>
        <LinkButton href="#main" variant="quiet">
          {t('readGuide')}
        </LinkButton>
      </div>
    </Card>
  )
}

function StepperSample({ current }: { readonly current: number }) {
  const t = useT(galleryMessages)
  return (
    <Stepper
      current={current}
      steps={[
        { id: 'guests', label: t('stepGuests') },
        { id: 'documents', label: t('stepDocuments') },
        { id: 'rules', label: t('stepRules') },
        { id: 'done', label: t('stepDone') },
      ]}
    />
  )
}

function DoorCodeSample() {
  const t = useT(galleryMessages)
  return (
    <DoorCode
      code="482915"
      label={t('frontDoor')}
      validFrom={ARRIVAL}
      validUntil={DEPARTURE}
      headingLevel={3}
    />
  )
}

export function GuestSection() {
  return (
    <GallerySection title="Guest pages" kicker="The stay, check-in, the door">
      <Specimen name="Stay card with facts (leaders), both languages">
        <BothLanguages>{() => <StaySample />}</BothLanguages>
      </Specimen>
      <Specimen name="Check-in stepper: first, middle, last step">
        <BothLanguages>
          {() => (
            <>
              <StepperSample current={0} />
              <StepperSample current={1} />
              <StepperSample current={3} />
            </>
          )}
        </BothLanguages>
      </Specimen>
      <Specimen name="Door code, both languages">
        <BothLanguages>{() => <DoorCodeSample />}</BothLanguages>
      </Specimen>
      <Specimen name="Door code: four and eight digits">
        <div className="gallery-languages">
          <DoorCode
            code="4815"
            validFrom={ARRIVAL}
            validUntil={DEPARTURE}
            headingLevel={3}
          />
          <DoorCode
            code="48291537"
            label="Lockbox"
            validFrom={ARRIVAL}
            validUntil={DEPARTURE}
            headingLevel={3}
          />
        </div>
      </Specimen>
    </GallerySection>
  )
}
