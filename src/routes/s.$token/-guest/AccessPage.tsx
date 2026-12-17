// The guest access page: the door code in large, high-contrast digits (decision 99), entrance instructions, the
// "your code has changed" banner, the hint to save the code, the lockbox fallback and "Code not working?". The page
// saves itself on the phone (public/sw.js) so the code and the night contact show without a connection, and saves
// itself again when a code appears while it is open (offline-save.ts).
import { ArrivalCard } from './Arrival'
import { useWindowEnded } from './use-window-ended'
import { accessPointTitle } from '#/modules/access'
import type { OfflineSaveResult } from '#/pwa/save-for-offline'
import type { GuestAccessItem, GuestAccessScreen } from '#/server/guest/access'
import {
  Button,
  Card,
  DoorCode,
  Heading,
  Notice,
  Stack,
  useLocale,
  useT,
} from '#/ui'
import type { Locale } from '#/ui'
import { AccessGuides } from '../../-guides/AccessGuides'
import { accessMessages } from './access-messages'
import { CodeNotWorking } from './CodeNotWorking'
import { GuestLink } from './guest-link'
import { HostContact } from './HostContact'
import { useOfflineSave } from './offline-save'
import {
  accessSignature,
  usePreparingRefresh,
  waitsForCode,
} from './preparing-refresh'

const BACKUP_ID = 'backup-code'

interface AccessPageProps {
  readonly token: string
  readonly lang: Locale | undefined
  readonly view: GuestAccessScreen
  readonly refreshAccess: (signal: AbortSignal) => Promise<void>
}

function showsCode(item: GuestAccessItem) {
  return item.code.kind === 'pin' || item.code.kind === 'static'
}

export function AccessPage({
  token,
  lang,
  view: original,
  refreshAccess,
}: AccessPageProps) {
  const expired = useWindowEnded(
    original.accessUntil.getTime(),
    original.serverNow.getTime(),
  )
  const ended = original.isAfterCheckOut || expired
  const view: GuestAccessScreen = ended
    ? {
        ...original,
        isAfterCheckOut: true,
        reportWindow: null,
        fallback: null,
        items: original.items
          .filter((i) => !i.isFallback)
          .map((item) => ({
            ...item,
            code: { kind: 'none' },
            codeChanged: false,
          })),
      }
    : original
  const t = useT(accessMessages)
  const saved = useOfflineSave(accessSignature(view))
  usePreparingRefresh(token, view)
  const main = view.items.filter((item) => !item.isFallback)
  const backup = view.items.filter((item) => item.isFallback)
  const hasBackupCode = backup.some(showsCode)
  const codeCount = main.filter(showsCode).length
  const hasCode = codeCount > 0
  const hasChangedCode = main.some((item) => item.codeChanged)
  const showsNotWorking =
    view.reportWindow !== null || (hasCode && view.emergencyPhone !== null)
  const showContact = !showsNotWorking && view.canReportProblem
  return (
    <Stack gap="lg" className="guest-access">
      <Heading
        level={1}
        kicker={
          codeCount > 1 ? t('doorCodes', { count: codeCount }) : t('kicker')
        }
      >
        {t('title')}
      </Heading>
      {saved === 'offline-copy' ? (
        <Notice
          tone="warning"
          title={t('savedCopyTitle')}
          actions={
            <Button
              variant="secondary"
              onClick={() => window.location.reload()}
            >
              {t('reloadButton')}
            </Button>
          }
        >
          {t('savedCopyText')}
        </Notice>
      ) : null}
      {view.kind === 'waiting_for_apartment' ? (
        <Notice tone="info" title={t('waitingTitle')} announce="none">
          {t('waitingText')}
        </Notice>
      ) : null}
      {view.kind === 'no_access' ? (
        <Notice tone="info" title={t('noAccessTitle')} announce="none">
          {t('noAccessText')}
        </Notice>
      ) : null}
      {view.kind === 'access' && !view.isCheckedIn && !view.isAfterCheckOut ? (
        <Notice tone="info" title={t('afterCheckInTitle')} announce="none">
          <Stack gap="sm">
            <span>{t('afterCheckInText')}</span>
            <span>
              <GuestLink
                to="/s/$token/check-in"
                token={token}
                lang={lang}
                look={{ variant: 'primary' }}
              >
                {t('checkInButton')}
              </GuestLink>
            </span>
          </Stack>
        </Notice>
      ) : null}
      {hasChangedCode ? (
        <Notice tone="warning" title={t('codeChangedTitle')}>
          {t('codeChangedText')}
        </Notice>
      ) : null}
      <Stack gap="lg" className={hasCode ? 'guest-columns' : undefined}>
        <Stack gap="lg">
          {main.map((item) => (
            <AccessItem key={item.accessPointId} item={item} view={view} />
          ))}
          {!ended && view.arrival ? (
            <ArrivalCard
              access
              arrival={view.arrival}
              token={token}
              lang={lang}
            />
          ) : null}
          <AccessGuides
            token={token}
            lang={lang}
            items={view.items.filter(
              (item) =>
                !item.guide ||
                (item.guide.slug !== view.arrival?.building?.slug &&
                  item.guide.slug !== view.arrival?.door?.slug),
            )}
          />
          {backup.length > 0 ? (
            <section
              id={BACKUP_ID}
              className="guest-section"
              tabIndex={-1}
              aria-labelledby={`${BACKUP_ID}-title`}
            >
              <Stack gap="md">
                <Heading level={2} size="lg" id={`${BACKUP_ID}-title`}>
                  {t(hasBackupCode ? 'backupTitle' : 'backupInstructions')}
                </Heading>
                <p className="ui-text">
                  {waitsForCode(view)
                    ? t('backupReasonNotConfirmed')
                    : t('backupReasonShownBefore')}
                </p>
                {backup.map((item) => (
                  <AccessItem
                    key={item.accessPointId}
                    item={item}
                    view={view}
                  />
                ))}
              </Stack>
            </section>
          ) : null}
        </Stack>
        {hasCode || showsNotWorking || showContact ? (
          <Stack gap="lg">
            {hasCode ? (
              <SaveHint saved={saved} multiple={codeCount > 1} />
            ) : null}
            {showContact ? (
              <HostContact emergencyPhone={view.emergencyPhone} />
            ) : null}
            {showsNotWorking ? (
              <CodeNotWorking
                token={token}
                emergencyPhone={view.emergencyPhone}
                canReportAtLoad={view.canReportCodeNotWorking}
                reportWindow={view.reportWindow}
                backup={
                  backup.length > 0
                    ? { id: BACKUP_ID, hasCode: hasBackupCode }
                    : null
                }
                refreshAccess={refreshAccess}
                serverNow={view.serverNow}
              />
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </Stack>
  )
}

function AccessItem({
  item,
  view,
}: {
  readonly item: GuestAccessItem
  readonly view: GuestAccessScreen
}) {
  const t = useT(accessMessages)
  const locale = useLocale()
  const { code } = item
  const name = accessPointTitle(item, locale)
  const instructions = item.instructions?.[locale]
  const text = instructions ? (
    <p className="ui-text guest-text">{instructions}</p>
  ) : null
  if (code.kind === 'pin' || code.kind === 'static') {
    const digits = code.kind === 'pin' ? code.pin : code.code
    return (
      <Stack gap="md">
        {view.window ? (
          <DoorCode
            label={name}
            code={digits}
            validFrom={view.window.startsAt}
            validUntil={view.window.endsAt}
          />
        ) : (
          <Card title={name}>
            <p className="guest-plain-code" translate="no">
              {digits}
            </p>
          </Card>
        )}
        {text}
      </Stack>
    )
  }
  return (
    <Card title={name}>
      <Stack gap="md">
        {code.kind === 'preparing' ? (
          <Notice tone="info" title={t('preparingTitle')} announce="none">
            {t('preparingText')}
          </Notice>
        ) : null}
        {text}
      </Stack>
    </Card>
  )
}

const SAVE_STATUS = {
  saved: 'saved',
  'stay-saved': 'staySaved',
  'offline-copy': 'offlineCopy',
  failed: 'saveFailed',
  unsupported: 'saveFailed',
} as const satisfies Record<OfflineSaveResult, string>

/** Suggests keeping the code on the phone, and says whether this page is saved for offline use. */
function SaveHint({
  saved,
  multiple,
}: {
  readonly saved: OfflineSaveResult | null
  readonly multiple: boolean
}) {
  const t = useT(accessMessages)
  return (
    <Card tone="inset" title={t(multiple ? 'saveCodesTitle' : 'saveTitle')}>
      <Stack gap="sm">
        <p className="ui-text">{t('saveText')}</p>
        <p className="guest-save-status" role="status">
          {saved === null ? t('saving') : t(SAVE_STATUS[saved])}
        </p>
      </Stack>
    </Card>
  )
}
