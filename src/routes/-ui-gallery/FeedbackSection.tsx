import { useState } from 'react'
import {
  Button,
  Dialog,
  EmptyState,
  LoadingText,
  Notice,
  Skeleton,
  TextField,
  useT,
} from '#/ui'
import { BothLanguages, GallerySection, Specimen } from './Specimen'
import { galleryMessages } from './gallery-messages'

function NoticeSample() {
  const t = useT(galleryMessages)
  return (
    <>
      <Notice tone="info" title={t('noticeInfoTitle')} announce="none">
        {t('noticeInfo')}
      </Notice>
      <Notice tone="success" title={t('noticeSuccessTitle')} announce="none">
        {t('noticeSuccess')}
      </Notice>
      <Notice tone="warning" title={t('noticeWarningTitle')} announce="none">
        {t('noticeWarning')}
      </Notice>
      <Notice
        tone="danger"
        title={t('noticeDangerTitle')}
        announce="none"
        actions={<Button variant="secondary">{t('callHost')}</Button>}
      >
        {t('noticeDanger')}
      </Notice>
    </>
  )
}

function EmptySample() {
  const t = useT(galleryMessages)
  return (
    <EmptyState
      title={t('emptyTitle')}
      titleLevel={3}
      action={<Button variant="primary">{t('checkIn')}</Button>}
    >
      {t('emptyText')}
    </EmptyState>
  )
}

function DialogSample() {
  const t = useT(galleryMessages)
  const [isOpen, setIsOpen] = useState(false)
  return (
    <>
      <div>
        <Button variant="danger" onClick={() => setIsOpen(true)}>
          {t('remove')}
        </Button>
      </div>
      <Dialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title={t('dialogTitle')}
        description={t('dialogText')}
        tone="danger"
        actions={
          <>
            <Button variant="secondary" onClick={() => setIsOpen(false)}>
              {t('cancel')}
            </Button>
            <Button variant="danger" onClick={() => setIsOpen(false)}>
              {t('remove')}
            </Button>
          </>
        }
      >
        <TextField
          label={t('surname')}
          name="dialog-surname"
          defaultValue="Ivanova"
        />
      </Dialog>
    </>
  )
}

export function FeedbackSection() {
  return (
    <GallerySection title="Feedback" kicker="Notices, loading, empty, dialog">
      <Specimen name="Notices, both languages">
        <BothLanguages>{() => <NoticeSample />}</BothLanguages>
      </Specimen>
      <Specimen name="Loading">
        <BothLanguages>
          {(locale) => (
            <>
              <LoadingText />
              <Skeleton
                hasHeading
                lines={3}
                label={locale === 'bg' ? 'Зарежда се' : 'Loading'}
              />
            </>
          )}
        </BothLanguages>
      </Specimen>
      <Specimen name="Empty state">
        <BothLanguages>{() => <EmptySample />}</BothLanguages>
      </Specimen>
      <Specimen name="Dialog: Escape, the close button or a click outside closes it">
        <BothLanguages>{() => <DialogSample />}</BothLanguages>
      </Specimen>
    </GallerySection>
  )
}
