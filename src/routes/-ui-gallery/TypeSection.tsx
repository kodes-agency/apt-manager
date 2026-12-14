import { Heading, Kicker, Lede, Prose, Text, useT } from '#/ui'
import { PROPERTY_BRAND } from '#/shared/brand'
import { BothLanguages, GallerySection, Specimen } from './Specimen'
import { galleryMessages } from './gallery-messages'

function TypeSample() {
  const t = useT(galleryMessages)
  return (
    <>
      <Heading level={3} size="xl" kicker={t('welcomeKicker')}>
        {t('welcomeTitle')}
      </Heading>
      <Lede>{t('welcomeLede')}</Lede>
      <Prose>
        <p>{t('prose')}</p>
        <ul>
          <li>{t('rulesHint')}</li>
          <li>{t('noticeSuccess')}</li>
        </ul>
      </Prose>
    </>
  )
}

export function TypeSection() {
  return (
    <GallerySection title="Type" kicker="Cormorant Garamond and Manrope">
      <Specimen name="Heading sizes">
        <Heading level={3} size="display">
          Display: {PROPERTY_BRAND}
        </Heading>
        <Heading level={3} size="xl">
          Extra large: Your stay
        </Heading>
        <Heading level={3} size="lg">
          Large: Getting in
        </Heading>
        <Heading level={3} size="md">
          Medium: The kitchen
        </Heading>
        <Heading level={4} size="sm">
          Small: Wi-Fi
        </Heading>
        <Kicker>Kicker: a small brass label</Kicker>
      </Specimen>
      <Specimen name="Text tones and numbers">
        <Text>
          Default ink. Old-style figures in reading text: 1 2 3 4 5 6 7 8 9 0.
        </Text>
        <Text tone="soft">Soft ink for secondary lines.</Text>
        <Text tone="faint" size="sm">
          Faint ink for hints and captions.
        </Text>
        <Text isNumeric>Numeric: 15:00 · 12.12.2026 · 1 240 лв.</Text>
      </Specimen>
      <Specimen name="Page opening, both languages">
        <BothLanguages>{() => <TypeSample />}</BothLanguages>
      </Specimen>
    </GallerySection>
  )
}
