import { Button, Cluster, LinkButton, useT } from '#/ui'
import { BothLanguages, GallerySection, Specimen } from './Specimen'
import { galleryMessages } from './gallery-messages'

function ActionSample() {
  const t = useT(galleryMessages)
  return (
    <Cluster gap="sm">
      <Button variant="primary" size="lg" isWide icon="arrow">
        {t('checkIn')}
      </Button>
      <Button variant="secondary">{t('readGuide')}</Button>
      <Button variant="primary" isLoading>
        {t('saving')}
      </Button>
    </Cluster>
  )
}

export function ActionSection() {
  return (
    <GallerySection title="Actions" kicker="Buttons and link-buttons">
      <Specimen name="Variants">
        <div className="gallery-row">
          <Button variant="primary">Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="quiet">Quiet</Button>
          <Button variant="danger">Danger</Button>
        </div>
      </Specimen>
      <Specimen name="Sizes, icon, disabled, focus">
        <div className="gallery-row">
          <Button variant="secondary" size="sm">
            Small
          </Button>
          <Button variant="secondary">Medium</Button>
          <Button variant="primary" size="lg" icon="arrow">
            Large
          </Button>
          <Button variant="primary" disabled>
            Disabled
          </Button>
          <Button variant="secondary" className="gallery-force-focus">
            Focused
          </Button>
        </div>
      </Specimen>
      <Specimen name="Loading keeps the width">
        <div className="gallery-row">
          <Button variant="primary">Save details</Button>
          <Button variant="primary" isLoading>
            Save details
          </Button>
          <Button variant="danger" isLoading>
            Revoke now
          </Button>
        </div>
      </Specimen>
      <Specimen name="Link-buttons">
        <div className="gallery-row">
          <LinkButton
            href="tel:+359000000000"
            variant="secondary"
            icon="person"
          >
            Call the host
          </LinkButton>
          <LinkButton href="#main" variant="quiet">
            Back to the top
          </LinkButton>
        </div>
      </Specimen>
      <Specimen name="Guest actions, both languages">
        <BothLanguages>{() => <ActionSample />}</BothLanguages>
      </Specimen>
    </GallerySection>
  )
}
