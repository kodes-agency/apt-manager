// "Code not working?" (spec 3.4, decision 80). The dialog is part of the page, so the night contact and 112 are in the
// saved copy and show without a connection. Telling the host and checking for a backup code or instructions
// need a connection. The number remains available if either request fails.
import { useEffect, useRef, useState } from 'react'
import { pressCodeNotWorkingFn } from '#/server/guest/access'
import { Button, Dialog, LinkButton, Notice, Stack, useT } from '#/ui'
import { accessMessages } from './access-messages'
import { EmergencyNumber } from './EmergencyNumber'
import { dialable } from './phone'
import { useReportOpen } from './report-window'
import type { ReportWindow } from './report-window'

const BACKUP_READ_TIMEOUT_MS = 12_000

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
  /** A backup can be instructions alone. Only offer a focus target already on the page. */
  readonly backup: { readonly id: string; readonly hasCode: boolean } | null
  readonly refreshAccess: (signal: AbortSignal) => Promise<void>
  /** The server's clock when the view was made (corrects a phone clock that runs late). */
  readonly serverNow: Date
}

export function CodeNotWorking({
  token,
  emergencyPhone,
  canReportAtLoad,
  reportWindow,
  backup,
  refreshAccess,
  serverNow,
}: CodeNotWorkingProps) {
  const t = useT(accessMessages)
  const [isOpen, setIsOpen] = useState(false)
  const focusBackupOnClose = useRef(false)
  const [progress, setProgress] = useState<Progress>('idle')
  const [checking, setChecking] = useState(false)
  const { isOpen: canReport, recheck } = useReportOpen(
    reportWindow,
    canReportAtLoad,
    serverNow,
  )

  const isDone = progress === 'reported' || progress === 'already_reported'
  const needsBackup = isDone && !backup && canReport
  // Retrying the read never submits another report or replaces the confirmation with a network error.
  useEffect(() => {
    if (!needsBackup || !checking) return
    const request = new AbortController()
    const timer = setTimeout(() => {
      request.abort()
      setChecking(false)
    }, BACKUP_READ_TIMEOUT_MS)
    const finished = () => {
      if (!request.signal.aborted) setChecking(false)
    }
    void refreshAccess(request.signal).then(finished, finished)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [checking, needsBackup, refreshAccess])

  const report = async () => {
    setProgress('working')
    try {
      const answer = await pressCodeNotWorkingFn({ data: { token } })
      if (answer.kind === 'unavailable') {
        setProgress('failed')
        return
      }
      setProgress(answer.outcome)
      if (answer.outcome !== 'not_available') setChecking(true)
    } catch {
      // No connection, or the server could not be reached: the number above still works.
      setProgress(navigator.onLine ? 'failed' : 'offline')
    }
  }

  const showBackup = () => {
    focusBackupOnClose.current = true
    setIsOpen(false)
  }

  // Dialog calls onClose after restoring focus to the opener, including on slow phones.
  const onClose = () => {
    setIsOpen(false)
    if (focusBackupOnClose.current) {
      focusBackupOnClose.current = false
      if (backup) document.getElementById(backup.id)?.focus()
    }
  }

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
        onClose={onClose}
        title={t('dialogTitle')}
        description={t('dialogText')}
        actions={
          isDone && backup ? (
            <Button variant="primary" onClick={showBackup}>
              {t(
                backup.hasCode ? 'showBackupButton' : 'showInstructionsButton',
              )}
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
          {needsBackup ? (
            <div>
              <Button
                variant="secondary"
                isLoading={checking}
                onClick={() => setChecking(true)}
              >
                {t(checking ? 'checkingBackup' : 'retryBackup')}
              </Button>
            </div>
          ) : null}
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
