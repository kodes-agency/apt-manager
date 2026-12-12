// "Code not working?" (spec 3.4, decision 80). The dialog is part of the page, so the night contact and 112 are in the
// saved copy and show without a connection. Telling the host (which also shows the backup code) needs one; without it
// the guest is pointed at the number.
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { pressCodeNotWorkingFn } from '#/server/guest/access'
import { Button, Dialog, LinkButton, Notice, Stack, useT } from '#/ui'
import { accessMessages } from './access-messages'
import { EmergencyNumber } from './EmergencyNumber'
import { dialable } from './phone'
import { useReportOpen } from './report-window'
import type { ReportWindow } from './report-window'

type Progress =
  | 'idle'
  | 'working'
  | 'reported'
  | 'already_reported'
  | 'not_available'
  | 'failed'
  | 'offline'

interface CodeNotWorkingProps {
  readonly token: string
  readonly emergencyPhone: string | null
  /** Whether the server offered the button when the page loaded (the first render matches its HTML). */
  readonly canReportAtLoad: boolean
  /** When the button is offered, by the phone's clock; null when never. */
  readonly reportWindow: ReportWindow | null
  /** The id of the backup section to move to once the backup code is shown. */
  readonly backupId: string
  /** The server's clock when the view was made (corrects a phone clock that runs late). */
  readonly serverNow: Date
}

export function CodeNotWorking({
  token,
  emergencyPhone,
  canReportAtLoad,
  reportWindow,
  backupId,
  serverNow,
}: CodeNotWorkingProps) {
  const t = useT(accessMessages)
  const router = useRouter()
  const [isOpen, setIsOpen] = useState(false)
  const [progress, setProgress] = useState<Progress>('idle')
  const { isOpen: canReport, recheck } = useReportOpen(
    reportWindow,
    canReportAtLoad,
    serverNow,
  )

  const report = async () => {
    setProgress('working')
    try {
      const answer = await pressCodeNotWorkingFn({ data: { token } })
      if (answer.kind === 'unavailable') {
        setProgress('failed')
        return
      }
      setProgress(answer.outcome)
      if (answer.outcome !== 'not_available') await router.invalidate()
    } catch {
      // No connection, or the server could not be reached: the number above still works.
      setProgress(navigator.onLine ? 'failed' : 'offline')
    }
  }

  const showBackup = () => {
    setIsOpen(false)
    // After the dialog has closed and given focus back, move to the backup code.
    setTimeout(() => document.getElementById(backupId)?.focus(), 0)
  }

  const isDone = progress === 'reported' || progress === 'already_reported'
  return (
    <>
      <div>
        <Button
          variant="secondary"
          size="lg"
          onClick={() => {
            recheck()
            setIsOpen(true)
          }}
        >
          {t('notWorkingButton')}
        </Button>
      </div>
      <Dialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title={t('dialogTitle')}
        description={t('dialogText')}
        actions={
          isDone ? (
            <Button variant="primary" onClick={showBackup}>
              {t('showBackupButton')}
            </Button>
          ) : (
            <Button variant="quiet" onClick={() => setIsOpen(false)}>
              {t('closeButton')}
            </Button>
          )
        }
      >
        <Stack gap="md">
          {emergencyPhone === null ? (
            <Notice tone="info" announce="none">
              {t('noPhone')}
            </Notice>
          ) : (
            <Stack gap="sm">
              <p className="ui-kicker">{t('phoneLabel')}</p>
              <p className="guest-phone" translate="no">
                {emergencyPhone}
              </p>
              <div>
                <LinkButton
                  href={`tel:${dialable(emergencyPhone)}`}
                  variant="primary"
                  size="lg"
                >
                  {t('callButton')}
                </LinkButton>
              </div>
            </Stack>
          )}
          <EmergencyNumber />
          {canReport && !isDone ? (
            <div>
              <Button
                variant="secondary"
                isLoading={progress === 'working'}
                onClick={() => void report()}
              >
                {t('reportButton')}
              </Button>
            </div>
          ) : null}
          {canReport ? null : (
            <Notice tone="info" announce="none">
              {t('notAvailableText')}
            </Notice>
          )}
          <Outcome progress={progress} />
        </Stack>
      </Dialog>
    </>
  )
}

function Outcome({ progress }: { readonly progress: Progress }) {
  const t = useT(accessMessages)
  if (progress === 'reported') {
    return <Notice tone="success">{t('reportedText')}</Notice>
  }
  if (progress === 'already_reported') {
    return <Notice tone="info">{t('alreadyText')}</Notice>
  }
  if (progress === 'not_available') {
    return <Notice tone="warning">{t('notAvailableText')}</Notice>
  }
  if (progress === 'failed') {
    return <Notice tone="danger">{t('unavailableText')}</Notice>
  }
  if (progress === 'offline') {
    return <Notice tone="warning">{t('offlineText')}</Notice>
  }
  return null
}
